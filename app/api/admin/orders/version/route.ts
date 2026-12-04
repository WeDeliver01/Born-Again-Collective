import { count, eq, max, sql } from "drizzle-orm";
import { getDb, schema as T } from "@/db/client";
import { getAdmin } from "@/server/auth/admin";

export const dynamic = "force-dynamic";

/**
 * A version string for the admin's order screens to watch, so a new order or a payment confirmed
 * by a provider shows up without a reload. With `id`, one order; without, the whole list.
 * Returns no order details.
 */
export async function GET(req: Request) {
  const headers = { "cache-control": "no-store" };
  if (!(await getAdmin())) return Response.json({ error: "sign in" }, { status: 401, headers });
  const id = new URL(req.url).searchParams.get("id");
  const db = getDb();
  if (id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return Response.json({ error: "not found" }, { status: 404, headers });
    const [row] = await db
      .select({
        status: T.orders.status,
        paymentStatus: T.orders.paymentStatus,
        refundedCents: T.orders.refundedCents,
        events: sql<string>`(select count(*) || ':' || coalesce(max(${T.orderEvents.createdAt})::text, '') from ${T.orderEvents} where ${T.orderEvents.orderId} = ${T.orders.id})`,
      })
      .from(T.orders)
      .where(eq(T.orders.id, id));
    if (!row) return Response.json({ error: "not found" }, { status: 404, headers });
    return Response.json(
      { version: `${row.status}:${row.paymentStatus}:${row.refundedCents}:${row.events}` },
      { headers },
    );
  }
  const [[orders], [events]] = await Promise.all([
    db.select({ n: count(), last: max(T.orders.createdAt) }).from(T.orders),
    db.select({ n: count(), last: max(T.orderEvents.createdAt) }).from(T.orderEvents),
  ]);
  return Response.json(
    { version: `${orders?.n}:${orders?.last?.toISOString()}:${events?.n}:${events?.last?.toISOString()}` },
    { headers },
  );
}
