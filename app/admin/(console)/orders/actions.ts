"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { type ActionState, bool, runAdmin, str } from "@/admin/action";
import { getDb, schema } from "@/db/client";
import { actorFor, requireAdmin } from "@/server/auth/admin";
import { isUserError } from "@/server/errors";
import { once, submissionKey } from "@/server/idempotency";
import { logger } from "@/server/logger";
import "@/server/payments/register";
import { ORDER_STATUSES, type OrderStatus } from "@/db/schema/commerce";
import type { Actor } from "@/server/audit";
import { enqueue } from "@/server/jobs/queue";
import {
  addOrderNote,
  cancelOrder,
  confirmEftPayment,
  OrderError,
  setOrderStatus,
} from "@/server/orders/lifecycle";
import { confirmPendingRefund, refundOrder } from "@/server/payments/refunds";
import { randsToCents } from "@/server/settings/fields";
import { bookCourierGuy, cancelCourierGuy, trackCourierGuy } from "@/server/shipping/courier-guy";
import { bookPudo, cancelPudo, trackPudo } from "@/server/shipping/pudo";
import { createManualShipment, SHIPMENT_STATUS_LABELS } from "@/server/shipping/shipments";

const done = (id: string) => {
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath("/admin/orders");
};

export async function confirmEftAction(
  orderId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  const key = submissionKey(form);
  return once(getDb(), key && `eft:${orderId}:${key}`, () => confirmEft(orderId, form));
}

function confirmEft(orderId: string, form: FormData): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const cents = randsToCents(str(form, "amount"));
    if (Number.isNaN(cents)) throw new OrderError("Enter the amount received", { amount: "Amount" });
    const r = await confirmEftPayment(tx, actor, orderId, {
      amountCents: cents,
      reference: str(form, "reference"),
    });
    done(orderId);
    return r === "already_paid"
      ? "This order was already paid."
      : "Payment confirmed. The customer has been emailed.";
  });
}

export async function setStatusAction(
  orderId: string,
  status: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    if (!(ORDER_STATUSES as readonly string[]).includes(status)) throw new OrderError("Unknown status");
    await setOrderStatus(tx, actor, orderId, status as OrderStatus, str(form, "note"));
    done(orderId);
    return "Order updated";
  });
}

export async function cancelOrderAction(
  orderId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const reason = str(form, "reason");
    if (reason.length < 3)
      throw new OrderError("Give a reason; the customer sees it.", { reason: "Required" });
    await cancelOrder(tx, orderId, {
      reason,
      actor,
      restock: form.get("restock") === "on",
      notify: form.get("notify") === "on",
    });
    done(orderId);
    return "Order cancelled";
  });
}

export async function addNoteAction(orderId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    await addOrderNote(tx, actor, orderId, str(form, "note"));
    done(orderId);
    return "Note added";
  });
}

const RESENDABLE = ["order_received_eft", "order_confirmed", "order_ready_for_pickup", "order_shipped"];

export async function resendEmailAction(
  orderId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx }) => {
    const template = str(form, "template");
    if (!RESENDABLE.includes(template)) throw new OrderError("Choose an email");
    await enqueue(tx, "notify.email", { template, orderId });
    done(orderId);
    return "Email queued";
  });
}

/** Refund all or part of a paid order. Runs its own transactions around the gateway call. */
export async function refundAction(orderId: string, _: ActionState, form: FormData): Promise<ActionState> {
  // A double click on Refund must not send two refunds.
  const key = submissionKey(form);
  return once(getDb(), key && `refund:${orderId}:${key}`, () => refund(orderId, form));
}

async function refund(orderId: string, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const actor = await actorFor(admin);
  const amountCents = randsToCents(str(form, "amount"));
  const lines: { lineId: string; quantity: number }[] = [];
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("line:")) continue;
    const q = Number(value);
    if (Number.isInteger(q) && q > 0) lines.push({ lineId: key.slice(5), quantity: q });
  }
  try {
    const r = await refundOrder(getDb(), actor, orderId, {
      amountCents: Number.isNaN(amountCents) ? 0 : amountCents,
      reason: str(form, "reason"),
      method: str(form, "method") === "gateway" ? "gateway" : "manual",
      manualReference: str(form, "manualReference"),
      restock: bool(form, "restock"),
      notify: bool(form, "notify"),
      lines,
    });
    done(orderId);
    revalidatePath("/admin/transactions");
    if (r.status === "failed")
      return {
        ok: false,
        message: `${r.error ?? "The gateway refused the refund."} Nothing was refunded. You can send the money by hand and record a manual refund.`,
        at: Date.now(),
      };
    return {
      ok: true,
      message:
        r.status === "pending" ? "Refund sent. Waiting for the gateway to confirm." : "Refund recorded.",
      at: Date.now(),
    };
  } catch (err) {
    if (isUserError(err))
      return { ok: false, message: err.message, fieldErrors: err.fieldErrors, at: Date.now() };
    logger.error({ err, orderId }, "refund failed");
    return { ok: false, message: "Something went wrong. The error has been logged.", at: Date.now() };
  }
}

export async function confirmRefundAction(
  orderId: string,
  refundId: string,
  _: ActionState,
  _form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    await confirmPendingRefund(tx, actor, refundId);
    done(orderId);
    return "Refund marked as completed";
  });
}

/** Shared wrapper for actions that run their own transactions around a courier API call. */
async function runCourier(orderId: string, fn: (actor: Actor) => Promise<string>): Promise<ActionState> {
  const admin = await requireAdmin();
  const actor = await actorFor(admin);
  try {
    const message = await fn(actor);
    done(orderId);
    revalidatePath("/admin/shipping");
    return { ok: true, message, at: Date.now() };
  } catch (err) {
    if (isUserError(err))
      return { ok: false, message: err.message, fieldErrors: err.fieldErrors, at: Date.now() };
    logger.error({ err, orderId }, "courier action failed");
    return { ok: false, message: "Something went wrong. The error has been logged.", at: Date.now() };
  }
}

export async function bookCourierAction(
  orderId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runCourier(orderId, async (actor) => {
    const s = await bookCourierGuy(getDb(), actor, orderId, {
      serviceCode: str(form, "serviceCode"),
      specialInstructions: str(form, "instructions"),
    });
    return `Booked. Waybill ${s.trackingReference ?? ""}. The customer has been emailed.`;
  });
}

export async function bookPudoAction(orderId: string, _: ActionState, _form: FormData): Promise<ActionState> {
  return runCourier(orderId, async (actor) => {
    const s = await bookPudo(getDb(), actor, orderId);
    const pin = (s.raw as { pincode?: string } | null)?.pincode;
    return `Booked with Pudo. Waybill ${s.trackingReference ?? ""}.${pin ? ` Drop-off PIN ${pin}.` : ""} The customer has been emailed.`;
  });
}

async function shipmentProvider(shipmentId: string) {
  const [s] = await getDb()
    .select({ provider: schema.shipments.provider })
    .from(schema.shipments)
    .where(eq(schema.shipments.id, shipmentId));
  return s?.provider ?? null;
}

export async function manualShipmentAction(
  orderId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const carrier = str(form, "carrier");
    await createManualShipment(tx, actor, orderId, {
      carrier: carrier === "pudo" || carrier === "courier_guy" ? carrier : "other",
      carrierName: str(form, "carrierName"),
      trackingReference: str(form, "trackingReference"),
      trackingUrl: str(form, "trackingUrl"),
    });
    done(orderId);
    return "Marked shipped. The customer has been emailed.";
  });
}

export async function trackNowAction(
  orderId: string,
  shipmentId: string,
  _: ActionState,
  _form: FormData,
): Promise<ActionState> {
  return runCourier(orderId, async () => {
    const track = (await shipmentProvider(shipmentId)) === "pudo" ? trackPudo : trackCourierGuy;
    const status = await getDb().transaction((tx) => track(tx, shipmentId));
    return status ? `Tracking checked: ${SHIPMENT_STATUS_LABELS[status]}` : "The courier had no update.";
  });
}

export async function cancelShipmentAction(
  orderId: string,
  shipmentId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runCourier(orderId, async (actor) => {
    const cancel = (await shipmentProvider(shipmentId)) === "pudo" ? cancelPudo : cancelCourierGuy;
    await cancel(getDb(), actor, shipmentId, str(form, "reason") || "Cancelled by admin");
    return "Shipment cancelled. The order is back to being prepared.";
  });
}
