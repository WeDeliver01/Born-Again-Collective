import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type Db, type DbOrTx, schema } from "@/db/client";
import type { PaymentMethod } from "@/db/schema/commerce";
import { type Actor, audit } from "@/server/audit";
import { enqueue } from "@/server/jobs/queue";
import { logger } from "@/server/logger";
import { addOrderEvent } from "@/server/orders/events";
import { OrderError, restockLines } from "@/server/orders/lifecycle";
import { recordSystemEvent } from "@/server/system-events";
import { formatMoney } from "@/ui/format";

const T = schema;

type PaymentRow = typeof T.payments.$inferSelect;

export interface RefundProvider {
  method: PaymentMethod;
  /** Send money back through the gateway. Throw a UserError with the provider's reason on failure. */
  refund(
    db: DbOrTx,
    payment: PaymentRow,
    amountCents: number,
    refundId: string,
  ): Promise<{ providerRef: string | null; status: "succeeded" | "pending" }>;
}

const providers = new Map<string, RefundProvider>();

export function registerRefundProvider(p: RefundProvider) {
  providers.set(p.method, p);
}

/** Whether money for this method can go back through the gateway's API. BobPay and EFT are manual. */
export function canRefundThroughGateway(method: PaymentMethod | null | undefined): boolean {
  return Boolean(method && providers.has(method));
}

export const refundSchema = z.object({
  amountCents: z.number().int().positive("Enter an amount"),
  reason: z.string().trim().min(3, "Give a reason").max(500),
  method: z.enum(["gateway", "manual"]),
  manualReference: z.string().trim().max(200).default(""),
  restock: z.boolean().default(false),
  notify: z.boolean().default(true),
  lines: z
    .array(z.object({ lineId: z.uuid(), quantity: z.number().int().min(0) }))
    .default([])
    .transform((ls) => ls.filter((l) => l.quantity > 0)),
});
export type RefundInput = z.input<typeof refundSchema>;

export interface RefundResult {
  refundId: string;
  status: "succeeded" | "pending" | "failed";
  error?: string;
}

/**
 * Refund all or part of a paid order.
 *
 * Manual refunds (BobPay, EFT, or money sent back by hand) are recorded at once. Gateway refunds
 * are written as pending first and committed, then the gateway is called outside any transaction,
 * then the result is recorded. A crash between the two leaves a pending refund the admin can see,
 * never money sent with no record of it.
 */
export async function refundOrder(
  db: Db,
  actor: Actor,
  orderId: string,
  raw: RefundInput,
): Promise<RefundResult> {
  const parsed = refundSchema.safeParse(raw);
  if (!parsed.success)
    throw new OrderError(
      parsed.error.issues[0]?.message ?? "Check the refund",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const input = parsed.data;

  const created = await db.transaction(async (tx) => {
    const [o] = await tx.select().from(T.orders).where(eq(T.orders.id, orderId)).for("update");
    if (!o) throw new OrderError("Order not found");
    if (o.paymentStatus === "unpaid") throw new OrderError("This order has not been paid.");
    const [pendingSum] = await tx
      .select({ cents: sql<number>`coalesce(sum(${T.refunds.amountCents}), 0)::int` })
      .from(T.refunds)
      .where(and(eq(T.refunds.orderId, orderId), eq(T.refunds.status, "pending")));
    const refundable = o.totalCents - o.refundedCents - (pendingSum?.cents ?? 0);
    if (input.amountCents > refundable)
      throw new OrderError(`The most you can refund is ${formatMoney(Math.max(refundable, 0))}.`, {
        amount: "Too much",
      });

    if (input.lines.length) {
      const lines = await tx
        .select()
        .from(T.orderLines)
        .where(
          and(
            eq(T.orderLines.orderId, orderId),
            inArray(
              T.orderLines.id,
              input.lines.map((l) => l.lineId),
            ),
          ),
        );
      for (const l of input.lines) {
        const line = lines.find((x) => x.id === l.lineId);
        if (!line) throw new OrderError("A refunded item is not on this order.");
        if (l.quantity > line.quantity - line.refundedQuantity)
          throw new OrderError(
            `Only ${line.quantity - line.refundedQuantity} of ${line.productTitle} can be refunded.`,
          );
      }
    }

    let payment: PaymentRow | undefined;
    if (input.method === "gateway") {
      if (!canRefundThroughGateway(o.paymentMethod))
        throw new OrderError(
          `${o.paymentMethod?.toUpperCase() ?? "This"} payments are refunded by hand. Send the money, then record it as a manual refund.`,
        );
      [payment] = await tx
        .select()
        .from(T.payments)
        .where(
          and(
            eq(T.payments.orderId, orderId),
            eq(T.payments.status, "succeeded"),
            eq(T.payments.provider, o.paymentMethod!),
          ),
        );
      if (!payment) throw new OrderError("No successful gateway payment was found for this order.");
    } else if (!input.manualReference) {
      throw new OrderError("Enter the reference of the money you sent back.", {
        manualReference: "Required",
      });
    }

    const [refund] = await tx
      .insert(T.refunds)
      .values({
        orderId,
        paymentId: payment?.id ?? null,
        amountCents: input.amountCents,
        reason: input.reason,
        method: input.method,
        status: "pending",
        manualReference: input.manualReference || null,
        restock: input.restock,
        lines: input.lines,
        actorEmail: actor.email,
      })
      .returning();
    await audit(tx, actor, {
      action: "order.refund_started",
      entityType: "order",
      entityId: orderId,
      after: { refundId: refund!.id, ...input },
    });
    if (input.method === "manual") await finalizeRefund(tx, refund!.id, { notify: input.notify });
    return { refund: refund!, payment };
  });

  if (input.method === "manual") return { refundId: created.refund.id, status: "succeeded" };

  const provider = providers.get(created.payment!.provider)!;
  try {
    const r = await provider.refund(db, created.payment!, input.amountCents, created.refund.id);
    await db.transaction(async (tx) => {
      await tx
        .update(T.refunds)
        .set({ providerRef: r.providerRef })
        .where(eq(T.refunds.id, created.refund.id));
      if (r.status === "succeeded") await finalizeRefund(tx, created.refund.id, { notify: input.notify });
      else
        await addOrderEvent(
          tx,
          orderId,
          "refund_pending",
          `Refund of ${formatMoney(input.amountCents)} sent to the gateway`,
          {
            actorEmail: actor.email,
          },
        );
    });
    return { refundId: created.refund.id, status: r.status };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err, orderId, refundId: created.refund.id }, "gateway refund failed");
    await db.transaction((tx) => failRefund(tx, created.refund.id, message));
    return { refundId: created.refund.id, status: "failed", error: message };
  }
}

/**
 * Apply a refund that has gone through: order totals, refunded quantities, stock and the
 * customer's email. Safe to call twice; only a pending refund is applied.
 */
export async function finalizeRefund(db: DbOrTx, refundId: string, opts: { notify?: boolean } = {}) {
  const [r] = await db.select().from(T.refunds).where(eq(T.refunds.id, refundId)).for("update");
  if (r?.status !== "pending") return false;
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, r.orderId)).for("update");
  if (!o) return false;
  const refundedCents = o.refundedCents + r.amountCents;
  await db
    .update(T.orders)
    .set({
      refundedCents,
      paymentStatus: refundedCents >= o.totalCents ? "refunded" : "partially_refunded",
      updatedAt: new Date(),
    })
    .where(eq(T.orders.id, o.id));
  await db.update(T.refunds).set({ status: "succeeded", error: null }).where(eq(T.refunds.id, refundId));

  const lines = r.lines ?? [];
  for (const l of lines) {
    await db
      .update(T.orderLines)
      .set({ refundedQuantity: sql`${T.orderLines.refundedQuantity} + ${l.quantity}` })
      .where(and(eq(T.orderLines.id, l.lineId), eq(T.orderLines.orderId, o.id)));
  }
  if (r.restock && lines.length) {
    const rows = await db
      .select({ id: T.orderLines.id, variantId: T.orderLines.variantId })
      .from(T.orderLines)
      .where(
        inArray(
          T.orderLines.id,
          lines.map((l) => l.lineId),
        ),
      );
    await restockLines(
      db,
      o.id,
      lines
        .map((l) => ({
          variantId: rows.find((x) => x.id === l.lineId)?.variantId ?? "",
          quantity: l.quantity,
        }))
        .filter((l) => l.variantId),
      `Refund on ${o.number}`,
      r.actorEmail,
    );
  }
  if (o.customerId)
    await db
      .update(T.customers)
      .set({ totalSpentCents: sql`greatest(${T.customers.totalSpentCents} - ${r.amountCents}, 0)` })
      .where(eq(T.customers.id, o.customerId));
  await addOrderEvent(db, o.id, "refunded", `Refund of ${formatMoney(r.amountCents)} issued`, {
    data: { refundId, method: r.method, reference: r.manualReference ?? r.providerRef },
    actorEmail: r.actorEmail,
    visibleToCustomer: true,
  });
  if (opts.notify !== false)
    await enqueue(
      db,
      "notify.email",
      {
        template: "refund_issued",
        orderId: o.id,
        vars: {
          refundAmount: formatMoney(r.amountCents),
          refundNote:
            r.method === "gateway"
              ? "It goes back to the card you paid with and usually shows within 5 to 10 working days."
              : "It has been paid back to you directly.",
        },
      },
      { dedupeKey: `email:refund_issued:${refundId}` },
    );
  return true;
}

export async function failRefund(db: DbOrTx, refundId: string, error: string) {
  const [r] = await db.select().from(T.refunds).where(eq(T.refunds.id, refundId)).for("update");
  if (r?.status !== "pending") return false;
  await db
    .update(T.refunds)
    .set({ status: "failed", error: error.slice(0, 1_000) })
    .where(eq(T.refunds.id, refundId));
  await addOrderEvent(
    db,
    r.orderId,
    "refund_failed",
    `Refund of ${formatMoney(r.amountCents)} failed: ${error}`,
    {
      actorEmail: r.actorEmail,
    },
  );
  await recordSystemEvent(db, "error", "payments", "A refund failed", { refundId, orderId: r.orderId });
  return true;
}

/** Admin confirms a pending gateway refund went through (seen in the gateway's dashboard). */
export async function confirmPendingRefund(db: DbOrTx, actor: Actor, refundId: string) {
  const applied = await finalizeRefund(db, refundId);
  if (!applied) throw new OrderError("This refund is not pending.");
  await audit(db, actor, { action: "order.refund_confirmed", entityType: "refund", entityId: refundId });
}
