import { and, eq, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { OrderStatus, PaymentMethod } from "@/db/schema/commerce";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";
import { enqueue } from "@/server/jobs/queue";
import { reopenCartAfterExpiry } from "@/server/recovery/service";
import { getSetting } from "@/server/settings/service";
import { recordSystemEvent } from "@/server/system-events";
import { addOrderEvent } from "./events";

const T = schema;

export class OrderError extends UserError {}

type OrderRow = typeof T.orders.$inferSelect;

async function lockOrder(db: DbOrTx, orderId: string): Promise<OrderRow> {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId)).for("update");
  if (!o) throw new OrderError("Order not found");
  return o;
}

export interface PaymentConfirmation {
  method: PaymentMethod;
  amountCents: number;
  providerRef?: string | null;
  /** Payment row to mark succeeded; otherwise the order's pending payment for this method. */
  paymentId?: string;
  actorEmail?: string | null;
  raw?: unknown;
}

export type MarkPaidResult = "paid" | "already_paid" | "amount_mismatch";

/**
 * Record that money arrived. Only call this from a verified gateway notification or an admin
 * confirming EFT. Idempotent: a second notification for a paid order changes nothing.
 */
export async function markOrderPaid(
  db: DbOrTx,
  orderId: string,
  p: PaymentConfirmation,
): Promise<MarkPaidResult> {
  const o = await lockOrder(db, orderId);
  if (o.paymentStatus !== "unpaid") return "already_paid";
  if (p.amountCents < o.totalCents) {
    await addOrderEvent(
      db,
      orderId,
      "payment_short",
      `Payment of ${(p.amountCents / 100).toFixed(2)} is less than the order total. Not marked paid.`,
      {
        data: { method: p.method, amountCents: p.amountCents, providerRef: p.providerRef },
      },
    );
    await recordSystemEvent(db, "warning", "payments", `Short payment on ${o.number}`, {
      orderId,
      amountCents: p.amountCents,
      totalCents: o.totalCents,
    });
    return "amount_mismatch";
  }
  const now = new Date();
  const wasCancelled = o.status === "cancelled";

  const reservations = await db
    .select()
    .from(T.stockReservations)
    .where(eq(T.stockReservations.orderId, orderId));
  const lines = await db.select().from(T.orderLines).where(eq(T.orderLines.orderId, orderId));
  const active = reservations.filter((r) => r.status === "active");
  const toTake = active.length
    ? active.map((r) => ({ variantId: r.variantId, quantity: r.quantity, reserved: true }))
    : wasCancelled
      ? // The hold expired before the money arrived: take the stock now, even if that oversells.
        Object.entries(
          lines.reduce<Record<string, number>>((acc, l) => {
            if (l.variantId) acc[l.variantId] = (acc[l.variantId] ?? 0) + l.quantity;
            return acc;
          }, {}),
        ).map(([variantId, quantity]) => ({ variantId, quantity, reserved: false }))
      : [];
  const lowStock: { variantId: string }[] = [];
  const inv = await getSetting(db, "inventory.defaults");
  for (const t of toTake.sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    const [v] = await db.select().from(T.variants).where(eq(T.variants.id, t.variantId)).for("update");
    if (v?.stockMode !== "tracked") continue;
    const onHand = v.onHand - t.quantity;
    await db
      .update(T.variants)
      .set({
        onHand,
        reserved: t.reserved ? Math.max(0, v.reserved - t.quantity) : v.reserved,
        updatedAt: now,
      })
      .where(eq(T.variants.id, v.id));
    await db.insert(T.inventoryMovements).values({
      variantId: v.id,
      delta: -t.quantity,
      reason: "sold",
      onHandAfter: onHand,
      orderId,
      note: o.number,
    });
    const threshold = v.lowStockThreshold ?? inv.lowStockThreshold;
    // Alert once, on the sale that takes stock on hand down to the threshold.
    if (onHand <= threshold && v.onHand > threshold) lowStock.push({ variantId: v.id });
    if (onHand < 0)
      await recordSystemEvent(
        db,
        "warning",
        "inventory",
        `${v.sku} oversold after a late payment on ${o.number}`,
        { orderId, variantId: v.id },
      );
  }
  if (active.length)
    await db
      .update(T.stockReservations)
      .set({ status: "consumed" })
      .where(and(eq(T.stockReservations.orderId, orderId), eq(T.stockReservations.status, "active")));

  const nextStatus: OrderStatus = "processing";
  await db
    .update(T.orders)
    .set({
      paymentStatus: "paid",
      paymentMethod: p.method,
      paidAt: now,
      status: nextStatus,
      expiresAt: null,
      cancelledAt: null,
      cancelReason: null,
      updatedAt: now,
    })
    .where(eq(T.orders.id, orderId));

  const [pending] = p.paymentId
    ? await db.select().from(T.payments).where(eq(T.payments.id, p.paymentId))
    : await db
        .select()
        .from(T.payments)
        .where(
          and(
            eq(T.payments.orderId, orderId),
            eq(T.payments.provider, p.method),
            eq(T.payments.status, "pending"),
          ),
        );
  if (pending) {
    await db
      .update(T.payments)
      .set({
        status: "succeeded",
        amountCents: p.amountCents,
        providerRef: p.providerRef ?? pending.providerRef,
        raw: (p.raw as object) ?? pending.raw,
        updatedAt: now,
      })
      .where(eq(T.payments.id, pending.id));
  } else {
    await db.insert(T.payments).values({
      orderId,
      provider: p.method,
      amountCents: p.amountCents,
      status: "succeeded",
      providerRef: p.providerRef ?? null,
      raw: (p.raw as object) ?? null,
    });
  }
  // A cancelled order that was paid uses its coupon after all.
  if (wasCancelled && o.couponCode) {
    const [c] = await db.select().from(T.coupons).where(eq(T.coupons.code, o.couponCode));
    if (c) {
      await db
        .update(T.coupons)
        .set({ timesUsed: sql`${T.coupons.timesUsed} + 1` })
        .where(eq(T.coupons.id, c.id));
      await db
        .insert(T.couponRedemptions)
        .values({ couponId: c.id, orderId, email: o.email, discountCents: o.discountCents })
        .onConflictDoNothing();
    }
  }
  if (o.quoteRequestId)
    await db
      .update(T.quoteRequests)
      .set({ status: "accepted", updatedAt: now })
      .where(eq(T.quoteRequests.id, o.quoteRequestId));
  if (o.customerId) {
    await db
      .update(T.customers)
      .set({
        orderCount: sql`${T.customers.orderCount} + 1`,
        totalSpentCents: sql`${T.customers.totalSpentCents} + ${o.totalCents}`,
        lastOrderAt: now,
      })
      .where(eq(T.customers.id, o.customerId));
  }
  await addOrderEvent(
    db,
    orderId,
    "paid",
    wasCancelled ? "Payment received after the order had expired. Please check stock." : "Payment received",
    {
      data: { method: p.method, amountCents: p.amountCents, providerRef: p.providerRef },
      actorEmail: p.actorEmail,
      visibleToCustomer: true,
    },
  );
  if (wasCancelled)
    await recordSystemEvent(db, "warning", "payments", `${o.number} was paid after it expired`, { orderId });
  await enqueue(
    db,
    "notify.email",
    { template: "order_confirmed", orderId },
    { dedupeKey: `email:order_confirmed:${orderId}` },
  );
  await enqueue(
    db,
    "notify.email",
    { template: "admin_new_order", orderId, toStaff: true },
    { dedupeKey: `email:admin_new_order:${orderId}` },
  );
  for (const l of lowStock) {
    await enqueue(
      db,
      "notify.email",
      { template: "admin_low_stock", variantId: l.variantId, toStaff: true },
      { dedupeKey: `email:low:${l.variantId}:${orderId}` },
    );
  }
  return "paid";
}

/** Admin confirms an EFT payment reflected in the bank account. */
export async function confirmEftPayment(
  db: DbOrTx,
  actor: Actor,
  orderId: string,
  input: { amountCents: number; reference: string },
): Promise<MarkPaidResult> {
  const o = await lockOrder(db, orderId);
  if (o.paymentMethod !== "eft") throw new OrderError("This order was not placed for EFT.");
  const result = await markOrderPaid(db, orderId, {
    method: "eft",
    amountCents: input.amountCents,
    providerRef: input.reference || null,
    actorEmail: actor.email,
  });
  if (result === "amount_mismatch")
    throw new OrderError(`The amount is less than the order total of R${(o.totalCents / 100).toFixed(2)}.`);
  await audit(db, actor, {
    action: "order.eft_confirmed",
    entityType: "order",
    entityId: orderId,
    after: input,
  });
  return result;
}

async function releaseReservations(db: DbOrTx, orderId: string) {
  const rs = await db
    .select()
    .from(T.stockReservations)
    .where(and(eq(T.stockReservations.orderId, orderId), eq(T.stockReservations.status, "active")));
  for (const r of rs.sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    await db
      .update(T.variants)
      .set({ reserved: sql`greatest(${T.variants.reserved} - ${r.quantity}, 0)` })
      .where(eq(T.variants.id, r.variantId));
  }
  if (rs.length)
    await db
      .update(T.stockReservations)
      .set({ status: "released" })
      .where(and(eq(T.stockReservations.orderId, orderId), eq(T.stockReservations.status, "active")));
}

/** Put sold items back on the shelf (cancelled paid order, or a refund with restock). */
export async function restockLines(
  db: DbOrTx,
  orderId: string,
  lines: { variantId: string; quantity: number }[],
  note: string,
  actorEmail: string | null,
) {
  for (const l of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    const [v] = await db.select().from(T.variants).where(eq(T.variants.id, l.variantId)).for("update");
    if (v?.stockMode !== "tracked" || l.quantity <= 0) continue;
    const onHand = v.onHand + l.quantity;
    await db.update(T.variants).set({ onHand, updatedAt: new Date() }).where(eq(T.variants.id, v.id));
    await db.insert(T.inventoryMovements).values({
      variantId: v.id,
      delta: l.quantity,
      reason: "restocked",
      onHandAfter: onHand,
      orderId,
      note,
      actorEmail,
    });
  }
}

/**
 * Cancel an order. Unpaid: stock holds are released and the coupon use given back. Paid: stock is
 * returned only when `restock` is set; money goes back through a refund, which is separate.
 */
export async function cancelOrder(
  db: DbOrTx,
  orderId: string,
  opts: { reason: string; actor?: Actor; restock?: boolean; notify?: boolean; expired?: boolean },
): Promise<boolean> {
  const o = await lockOrder(db, orderId);
  if (o.status === "cancelled") return false;
  if (["shipped", "delivered", "collected"].includes(o.status))
    throw new OrderError("This order has already left. Refund it instead.");
  const now = new Date();
  if (o.paymentStatus === "unpaid") {
    await releaseReservations(db, orderId);
    const redemptions = await db
      .delete(T.couponRedemptions)
      .where(eq(T.couponRedemptions.orderId, orderId))
      .returning();
    for (const r of redemptions) {
      await db
        .update(T.coupons)
        .set({ timesUsed: sql`greatest(${T.coupons.timesUsed} - 1, 0)` })
        .where(eq(T.coupons.id, r.couponId));
    }
    await db
      .update(T.payments)
      .set({ status: "cancelled", updatedAt: now })
      .where(and(eq(T.payments.orderId, orderId), eq(T.payments.status, "pending")));
  } else if (opts.restock) {
    const lines = await db.select().from(T.orderLines).where(eq(T.orderLines.orderId, orderId));
    await restockLines(
      db,
      orderId,
      lines
        .filter((l) => l.variantId)
        .map((l) => ({ variantId: l.variantId!, quantity: l.quantity - l.refundedQuantity })),
      `Cancelled ${o.number}`,
      opts.actor?.email ?? null,
    );
  }
  await db
    .update(T.orders)
    .set({
      status: "cancelled",
      cancelledAt: now,
      cancelReason: opts.reason,
      expiresAt: null,
      updatedAt: now,
    })
    .where(eq(T.orders.id, orderId));
  await addOrderEvent(db, orderId, opts.expired ? "expired" : "cancelled", opts.reason, {
    actorEmail: opts.actor?.email,
    visibleToCustomer: true,
  });
  if (opts.actor)
    await audit(db, opts.actor, {
      action: "order.cancelled",
      entityType: "order",
      entityId: orderId,
      after: { reason: opts.reason, restock: Boolean(opts.restock) },
    });
  if (opts.notify !== false) {
    await enqueue(
      db,
      "notify.email",
      { template: "order_cancelled", orderId, vars: { reason: opts.reason } },
      { dedupeKey: `email:order_cancelled:${orderId}` },
    );
  }
  return true;
}

/** Job: cancel an unpaid order whose hold has run out. Safe to run more than once. */
export async function expireOrder(db: DbOrTx, orderId: string, now = new Date()): Promise<boolean> {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId));
  if (o?.paymentStatus !== "unpaid" || !["pending_payment", "awaiting_eft"].includes(o.status)) return false;
  if (o.expiresAt && o.expiresAt > now) return false;
  const cancelled = await cancelOrder(db, orderId, {
    reason:
      o.status === "awaiting_eft"
        ? "We did not receive the EFT payment in time."
        : "Payment was not completed.",
    expired: true,
    // A card checkout that was abandoned gets no email; an EFT order the customer was waiting on does.
    notify: o.status === "awaiting_eft",
  });
  // The customer left the card payment page: give them their bag back, and remind them about it.
  if (cancelled && o.status === "pending_payment") await reopenCartAfterExpiry(db, orderId, o.createdAt);
  return cancelled;
}

const TRANSITIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  processing: ["ready_for_pickup", "shipped"],
  ready_for_pickup: ["collected", "processing"],
  shipped: ["delivered"],
};

/** Admin moves a paid order along. Courier bookings set "shipped" themselves. */
export async function setOrderStatus(
  db: DbOrTx,
  actor: Actor,
  orderId: string,
  next: OrderStatus,
  note = "",
): Promise<void> {
  const o = await lockOrder(db, orderId);
  if (o.paymentStatus === "unpaid") throw new OrderError("This order is not paid yet.");
  if (!TRANSITIONS[o.status]?.includes(next))
    throw new OrderError(
      `An order that is ${o.status.replace(/_/g, " ")} cannot become ${next.replace(/_/g, " ")}.`,
    );
  if (next === "ready_for_pickup" && o.delivery?.method !== "pickup")
    throw new OrderError("Only collection orders can be marked ready to collect.");
  await db.update(T.orders).set({ status: next, updatedAt: new Date() }).where(eq(T.orders.id, orderId));
  const messages: Partial<Record<OrderStatus, string>> = {
    ready_for_pickup: "Ready to collect",
    collected: "Collected",
    shipped: "Shipped",
    delivered: "Delivered",
    processing: "Back to processing",
  };
  await addOrderEvent(db, orderId, next, note ? `${messages[next]}: ${note}` : messages[next]!, {
    actorEmail: actor.email,
    visibleToCustomer: next !== "processing",
  });
  await audit(db, actor, {
    action: "order.status_changed",
    entityType: "order",
    entityId: orderId,
    before: { status: o.status },
    after: { status: next },
  });
  const template =
    next === "ready_for_pickup"
      ? "order_ready_for_pickup"
      : next === "delivered" || next === "collected"
        ? "order_delivered"
        : null;
  if (template)
    await enqueue(db, "notify.email", { template, orderId }, { dedupeKey: `email:${template}:${orderId}` });
  if (next === "delivered" || next === "collected") await scheduleReviewRequest(db, orderId);
}

/** Queue the review request email for the configured number of days after delivery. */
export async function scheduleReviewRequest(db: DbOrTx, orderId: string) {
  const r = await getSetting(db, "reviews.request");
  if (!r.enabled) return;
  await enqueue(
    db,
    "reviews.request",
    { orderId },
    { runAt: new Date(Date.now() + r.delayDays * 86_400_000), dedupeKey: `reviews.request:${orderId}` },
  );
}

export async function addOrderNote(db: DbOrTx, actor: Actor, orderId: string, note: string) {
  const text = note.trim().slice(0, 2_000);
  if (!text) throw new OrderError("Write a note first.");
  await lockOrder(db, orderId);
  await addOrderEvent(db, orderId, "note", text, { actorEmail: actor.email });
}
