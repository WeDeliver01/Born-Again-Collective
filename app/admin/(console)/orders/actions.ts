"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, runAdmin, str } from "@/admin/action";
import { ORDER_STATUSES, type OrderStatus } from "@/db/schema/commerce";
import { enqueue } from "@/server/jobs/queue";
import {
  addOrderNote,
  cancelOrder,
  confirmEftPayment,
  OrderError,
  setOrderStatus,
} from "@/server/orders/lifecycle";
import { randsToCents } from "@/server/settings/fields";

const done = (id: string) => {
  revalidatePath(`/admin/orders/${id}`);
  revalidatePath("/admin/orders");
};

export async function confirmEftAction(
  orderId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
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
