import { type DbOrTx, schema } from "@/db/client";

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
}
