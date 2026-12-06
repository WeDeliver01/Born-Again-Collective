import { type DbOrTx, schema } from "@/db/client";
import { queueOperandisOrders } from "@/server/analytics/operandis";

/**
 * Add to an order's timeline. Every change to an order writes one, so this is also where the
 * change is queued for reporting (Operandis), in the same transaction.
 */
export async function addOrderEvent(
  db: DbOrTx,
  orderId: string,
  type: string,
  message: string,
  opts: { data?: Record<string, unknown>; actorEmail?: string | null; visibleToCustomer?: boolean } = {},
) {
  await db.insert(schema.orderEvents).values({
    orderId,
    type,
    message,
    data: opts.data ?? null,
    actorEmail: opts.actorEmail ?? null,
    visibleToCustomer: opts.visibleToCustomer ?? false,
  });
  await queueOperandisOrders(db, [orderId]);
}
