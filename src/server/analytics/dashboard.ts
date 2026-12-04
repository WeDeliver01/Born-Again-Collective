import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { getSetting } from "@/server/settings/service";

const T = schema;
export const STORE_TZ = "Africa/Johannesburg";

export const FUNNEL_STEPS = [
  { type: "visit", label: "Visited" },
  { type: "product_view", label: "Viewed a product" },
  { type: "add_to_cart", label: "Added to bag" },
  { type: "checkout_start", label: "Started checkout" },
  { type: "order_placed", label: "Placed an order" },
] as const;

/** Midnight in the store's time zone, `daysAgo` days back. */
function storeMidnight(daysAgo: number) {
  return sql<Date>`((date_trunc('day', now() at time zone ${STORE_TZ}) - make_interval(days => ${daysAgo})) at time zone ${STORE_TZ})`;
}

const net = sql<number>`coalesce(sum(${T.orders.totalCents} - ${T.orders.refundedCents}), 0)::int`;

async function salesSince(db: DbOrTx, daysAgo: number, untilDaysAgo?: number) {
  const conds = [isNotNull(T.orders.paidAt), gte(T.orders.paidAt, storeMidnight(daysAgo))];
  if (untilDaysAgo !== undefined) conds.push(sql`${T.orders.paidAt} < ${storeMidnight(untilDaysAgo)}`);
  const [r] = await db
    .select({ revenue: net, orders: count() })
    .from(T.orders)
    .where(and(...conds));
  return { revenueCents: r?.revenue ?? 0, orders: r?.orders ?? 0 };
}

/** Net sales (after refunds) by paid date: today, the last 7 and 30 days, and the 30 before that. */
export async function salesSummary(db: DbOrTx) {
  const [today, week, month, prevMonth] = await Promise.all([
    salesSince(db, 0),
    salesSince(db, 6),
    salesSince(db, 29),
    salesSince(db, 59, 29),
  ]);
  const aov = (s: { revenueCents: number; orders: number }) =>
    s.orders ? Math.round(s.revenueCents / s.orders) : 0;
  return { today, week, month, prevMonth, aovCents: aov(month), prevAovCents: aov(prevMonth) };
}

/** One row per day for the last `days` days, zero-filled, in the store's time zone. */
export async function revenueByDay(db: DbOrTx, days = 30) {
  const rows = await db.execute<{ day: string; revenue: number; orders: number }>(sql`
    with d as (
      select generate_series(
        date_trunc('day', now() at time zone ${STORE_TZ}) - make_interval(days => ${days - 1}),
        date_trunc('day', now() at time zone ${STORE_TZ}),
        interval '1 day'
      )::date as day
    )
    select to_char(d.day, 'YYYY-MM-DD') as day,
      coalesce(sum(o.total_cents - o.refunded_cents), 0)::int as revenue,
      count(o.id)::int as orders
    from d
    left join orders o
      on o.paid_at is not null
      and (o.paid_at at time zone ${STORE_TZ})::date = d.day
    group by d.day
    order by d.day`);
  return [...rows].map((r) => ({ day: r.day, revenueCents: Number(r.revenue), orders: Number(r.orders) }));
}

/** Distinct browsing sessions reaching each step in the last `days` days. */
export async function funnel(db: DbOrTx, days = 30) {
  const rows = await db
    .select({
      type: T.analyticsEvents.type,
      sessions: sql<number>`count(distinct ${T.analyticsEvents.sessionId})::int`,
    })
    .from(T.analyticsEvents)
    .where(gte(T.analyticsEvents.createdAt, storeMidnight(days - 1)))
    .groupBy(T.analyticsEvents.type);
  return FUNNEL_STEPS.map((s) => ({ ...s, sessions: rows.find((r) => r.type === s.type)?.sessions ?? 0 }));
}

/** Best sellers by net units over the last `days` days. Gift box contents are not counted separately. */
export async function topProducts(db: DbOrTx, days = 30, limit = 5) {
  return db
    .select({
      productId: T.orderLines.productId,
      title: T.orderLines.productTitle,
      units: sql<number>`sum(${T.orderLines.quantity})::int`,
      revenueCents: sql<number>`sum(${T.orderLines.quantity} * ${T.orderLines.unitPriceCents})::int`,
    })
    .from(T.orderLines)
    .innerJoin(T.orders, eq(T.orders.id, T.orderLines.orderId))
    .where(
      and(
        isNotNull(T.orders.paidAt),
        gte(T.orders.paidAt, storeMidnight(days - 1)),
        isNull(T.orderLines.parentLineId),
        sql`${T.orders.paymentStatus} <> 'refunded'`,
      ),
    )
    .groupBy(T.orderLines.productId, T.orderLines.productTitle)
    .orderBy(desc(sql`sum(${T.orderLines.quantity})`))
    .limit(limit);
}

/** What needs doing now: orders to pack, EFTs to check, stock to reorder, reviews and quotes to answer. */
export async function workQueue(db: DbOrTx) {
  const defaults = await getSetting(db, "inventory.defaults");
  const threshold = sql<number>`coalesce(${T.variants.lowStockThreshold}, ${defaults.lowStockThreshold})`;
  const [[toFulfil], [awaitingEft], lowStock, [reviews], [quotes], recent] = await Promise.all([
    db.select({ n: count() }).from(T.orders).where(eq(T.orders.status, "processing")),
    db.select({ n: count() }).from(T.orders).where(eq(T.orders.status, "awaiting_eft")),
    db
      .select({
        id: T.variants.id,
        sku: T.variants.sku,
        variant: T.variants.title,
        product: T.products.title,
        available: sql<number>`(${T.variants.onHand} - ${T.variants.reserved})::int`,
      })
      .from(T.variants)
      .innerJoin(T.products, eq(T.products.id, T.variants.productId))
      .where(
        and(
          eq(T.variants.stockMode, "tracked"),
          eq(T.variants.active, true),
          sql`${T.products.status} <> 'archived'`,
          sql`${T.variants.onHand} - ${T.variants.reserved} <= ${threshold}`,
        ),
      )
      .orderBy(asc(sql`${T.variants.onHand} - ${T.variants.reserved}`))
      .limit(6),
    db.select({ n: count() }).from(T.reviews).where(eq(T.reviews.status, "pending")),
    db
      .select({ n: count() })
      .from(T.quoteRequests)
      .where(inArray(T.quoteRequests.status, ["new"])),
    db
      .select({
        id: T.orders.id,
        number: T.orders.number,
        status: T.orders.status,
        firstName: T.orders.firstName,
        lastName: T.orders.lastName,
        totalCents: T.orders.totalCents,
        createdAt: T.orders.createdAt,
      })
      .from(T.orders)
      .orderBy(desc(T.orders.createdAt))
      .limit(8),
  ]);
  return {
    toFulfil: toFulfil?.n ?? 0,
    awaitingEft: awaitingEft?.n ?? 0,
    lowStock,
    pendingReviews: reviews?.n ?? 0,
    newQuotes: quotes?.n ?? 0,
    recent,
  };
}
