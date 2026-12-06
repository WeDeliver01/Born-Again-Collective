import "server-only";
import { asc, eq, gt, inArray, max } from "drizzle-orm";
import { z } from "zod";
import { type Db, type DbOrTx, schema as T } from "@/db/client";
import { callApi } from "@/server/integrations/http";
import {
  getIntegrationCredentials,
  type IntegrationCredentials,
  isIntegrationEnabled,
  markIntegrationResult,
} from "@/server/integrations/service";
import { enqueue } from "@/server/jobs/queue";
import type { JobHandler } from "@/server/jobs/runner";
import { recordSystemEvent } from "@/server/system-events";

/**
 * Operandis (business.operandis.co.za) receives the store's orders and products for reporting.
 * We push; they never call us. Each order is sent again whenever it changes (every order event
 * queues it), the whole history is sent when the integration is switched on, and products are
 * sent every hour. Operandis saves by id, so sending the same order twice only updates it.
 *
 * Operandis rejects a request that has any field it does not know, so the payloads below hold
 * exactly the fields it accepts.
 */

const KEY = "operandis";
/** Operandis takes at most 200 records per request. */
export const OPERANDIS_BATCH = 200;
const ORDERS_PATH = /\/ingest\/orders\/?$/;

export type OperandisStatus = "pending" | "paid" | "partially_refunded" | "refunded" | "cancelled";

export interface OperandisOrder {
  id: string;
  number: string;
  created_at: string;
  updated_at: string;
  status: OperandisStatus;
  currency: "ZAR";
  subtotal: string;
  discount: string;
  shipping: string;
  tax: string;
  total: string;
  refunded: string;
  customer: { name: string; email: string };
  items: { name: string; sku: string; quantity: number; unit_price: string; total: string }[];
}

export interface OperandisProduct {
  id: string;
  name: string;
  sku: string;
  price: string;
  status: "active" | "draft" | "archived";
  stock_quantity?: number;
}

interface IngestResult {
  received: number;
  saved: number;
  problems: { index: number; id: string; message: string }[];
}

/** Cents to the rand string Operandis expects ("1150.00"). Integer arithmetic only. */
export function rand(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Our order and payment status, in Operandis's five. Money that came back outranks the order state. */
export function operandisStatus(o: {
  status: string;
  paymentStatus: "unpaid" | "paid" | "partially_refunded" | "refunded";
}): OperandisStatus {
  if (o.paymentStatus === "refunded") return "refunded";
  if (o.paymentStatus === "partially_refunded") return "partially_refunded";
  if (o.status === "cancelled") return "cancelled";
  if (o.paymentStatus === "paid") return "paid";
  return "pending";
}

/** The products address sits next to the orders address that the admin pastes in. */
export function operandisUrls(ordersUrl: string): { orders: string; products: string } {
  const url = ordersUrl.trim().replace(/\/+$/, "");
  if (!url.startsWith("https://") || !ORDERS_PATH.test(url))
    throw new Error("The Operandis address must start with https:// and end in /ingest/orders");
  return { orders: url, products: url.replace(ORDERS_PATH, "/ingest/products") };
}

function lineName(l: { productTitle: string; variantTitle: string }): string {
  const v = l.variantTitle.trim();
  return v && v !== "Default" ? `${l.productTitle} (${v})` : l.productTitle;
}

export function toOperandisOrder(
  o: typeof T.orders.$inferSelect,
  lines: (typeof T.orderLines.$inferSelect)[],
  updatedAt: Date,
): OperandisOrder {
  return {
    id: o.id,
    number: o.number,
    created_at: o.createdAt.toISOString(),
    updated_at: updatedAt.toISOString(),
    status: operandisStatus(o),
    currency: "ZAR",
    subtotal: rand(o.subtotalCents),
    discount: rand(o.discountCents),
    shipping: rand(o.shippingCents),
    tax: rand(o.taxCents),
    total: rand(o.totalCents),
    refunded: rand(o.refundedCents),
    // After a POPIA erasure the order holds a placeholder name and address, so that is what goes.
    customer: { name: `${o.firstName} ${o.lastName}`.trim(), email: o.email },
    items: [...lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => ({
        name: lineName(l),
        sku: l.sku,
        quantity: l.quantity,
        unit_price: rand(l.unitPriceCents),
        total: rand(l.lineTotalCents),
      })),
  };
}

export function toOperandisProduct(
  p: typeof T.products.$inferSelect,
  v: typeof T.variants.$inferSelect,
  variantCount: number,
): OperandisProduct {
  return {
    id: v.id,
    name: variantCount > 1 && v.title !== "Default" ? `${p.title} (${v.title})` : p.title,
    sku: v.sku,
    price: rand(v.priceCents),
    status: p.status === "active" && !v.active ? "archived" : p.status,
    ...(v.stockMode === "tracked" ? { stock_quantity: Math.max(0, v.onHand - v.reserved) } : {}),
  };
}

async function credentials(
  db: DbOrTx,
): Promise<{ creds: IntegrationCredentials; urls: ReturnType<typeof operandisUrls> } | null> {
  const creds = await getIntegrationCredentials(db, KEY);
  if (!creds?.config.pushKey || !creds.config.ordersUrl) return null;
  return { creds, urls: operandisUrls(creds.config.ordersUrl) };
}

/**
 * Send one batch. A failed request (network, 4xx, 5xx) throws so the job retries. Records Operandis
 * refused one by one come back in `problems` with a 200; retrying would not help, so they are
 * reported on the integrations page and in System events instead.
 */
async function push(
  db: Db,
  kind: "orders" | "products",
  records: OperandisOrder[] | OperandisProduct[],
  target: NonNullable<Awaited<ReturnType<typeof credentials>>>,
): Promise<IngestResult> {
  const res = await callApi<IngestResult & { error?: { message?: string } }>(db, {
    integration: KEY,
    operation: kind,
    method: "POST",
    url: target.urls[kind],
    headers: { authorization: `Bearer ${target.creds.config.pushKey}` },
    body: { [kind]: records },
    timeoutMs: 30_000,
  });
  if (!res.ok) {
    const reason = res.data?.error?.message ?? `HTTP ${res.status}`;
    await markIntegrationResult(db, KEY, `Sending ${kind} failed: ${reason}`);
    throw new Error(`Operandis ${kind}: ${reason}`);
  }
  const problems = res.data?.problems ?? [];
  if (problems.length) {
    const first = problems[0]!;
    await markIntegrationResult(
      db,
      KEY,
      `${problems.length} of ${records.length} ${kind} not accepted. First: ${first.id || `#${first.index}`}: ${first.message}`,
    );
    await recordSystemEvent(db, "warning", KEY, `Operandis did not accept ${problems.length} ${kind}`, {
      problems: problems.slice(0, 20),
    });
  } else {
    await markIntegrationResult(db, KEY, null);
  }
  return res.data;
}

/** Build and send these orders as they are now. */
export async function pushOrders(db: Db, orderIds: string[]): Promise<number> {
  const target = await credentials(db);
  if (!target || !orderIds.length) return 0;
  let sent = 0;
  for (let i = 0; i < orderIds.length; i += OPERANDIS_BATCH) {
    const ids = orderIds.slice(i, i + OPERANDIS_BATCH);
    const [orders, lines, events] = await Promise.all([
      db.select().from(T.orders).where(inArray(T.orders.id, ids)),
      db.select().from(T.orderLines).where(inArray(T.orderLines.orderId, ids)),
      db
        .select({ orderId: T.orderEvents.orderId, at: max(T.orderEvents.createdAt) })
        .from(T.orderEvents)
        .where(inArray(T.orderEvents.orderId, ids))
        .groupBy(T.orderEvents.orderId),
    ]);
    if (!orders.length) continue;
    const records = orders.map((o) => {
      const last = events.find((e) => e.orderId === o.id)?.at;
      const updated = last && last > o.updatedAt ? last : o.updatedAt;
      return toOperandisOrder(
        o,
        lines.filter((l) => l.orderId === o.id),
        updated,
      );
    });
    await push(db, "orders", records, target);
    sent += records.length;
  }
  return sent;
}

/** Every variant of every product, one Operandis product each, so order lines match by SKU. */
export async function pushProducts(db: Db): Promise<number> {
  const target = await credentials(db);
  if (!target) return 0;
  const rows = await db
    .select({ p: T.products, v: T.variants })
    .from(T.variants)
    .innerJoin(T.products, eq(T.products.id, T.variants.productId))
    .orderBy(asc(T.products.id), asc(T.variants.position), asc(T.variants.id));
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.p.id, (counts.get(r.p.id) ?? 0) + 1);
  const records = rows.map((r) => toOperandisProduct(r.p, r.v, counts.get(r.p.id)!));
  for (let i = 0; i < records.length; i += OPERANDIS_BATCH)
    await push(db, "products", records.slice(i, i + OPERANDIS_BATCH), target);
  return records.length;
}

/**
 * Queue these orders to be sent, in the caller's transaction. Does nothing while Operandis is off;
 * switching it on sends the whole history.
 */
export async function queueOperandisOrders(db: DbOrTx, orderIds: string[]): Promise<void> {
  if (!orderIds.length || !(await isIntegrationEnabled(db, KEY))) return;
  for (let i = 0; i < orderIds.length; i += OPERANDIS_BATCH) {
    // A few seconds' grace lets the rest of the same change commit and be sent in one go.
    await enqueue(
      db,
      "operandis.orders",
      { orderIds: orderIds.slice(i, i + OPERANDIS_BATCH) },
      { runAt: new Date(Date.now() + 10_000) },
    );
  }
}

const ordersPayload = z.object({ orderIds: z.array(z.uuid()).max(OPERANDIS_BATCH) });

export const operandisOrdersJob: JobHandler = async (payload, { db }) => {
  await pushOrders(db, ordersPayload.parse(payload).orderIds);
};

export const operandisProductsJob: JobHandler = async (_payload, { db }) => {
  await pushProducts(db);
};

const backfillPayload = z.object({ run: z.uuid(), after: z.uuid().optional() });

/**
 * One page of the history; each page queues the next until none is left. Paged by id, which is
 * exact (timestamps lose their microseconds in JavaScript), and order does not matter to Operandis.
 */
export const operandisBackfillJob: JobHandler = async (payload, { db }) => {
  const { run, after } = backfillPayload.parse(payload);
  if (!(await isIntegrationEnabled(db, KEY))) return;
  const page = await db
    .select({ id: T.orders.id })
    .from(T.orders)
    .where(after ? gt(T.orders.id, after) : undefined)
    .orderBy(asc(T.orders.id))
    .limit(OPERANDIS_BATCH);
  if (!page.length) return;
  await pushOrders(
    db,
    page.map((o) => o.id),
  );
  if (page.length < OPERANDIS_BATCH) return;
  const last = page[page.length - 1]!.id;
  // A retried page must not start a second chain.
  await enqueue(
    db,
    "operandis.backfill",
    { run, after: last },
    { dedupeKey: `operandis.backfill:${run}:${last}` },
  );
};
