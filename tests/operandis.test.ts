import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import {
  OPERANDIS_BATCH,
  operandisBackfillJob,
  operandisStatus,
  operandisUrls,
  pushOrders,
  pushProducts,
  rand,
  toOperandisProduct,
} from "@/server/analytics/operandis";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { eraseCustomer } from "@/server/customers/privacy";
import { getIntegrationView, IntegrationInputError, saveIntegration } from "@/server/integrations/service";
import type { ClaimedJob } from "@/server/jobs/queue";
import { createOrderFromCart } from "@/server/orders/create";
import { confirmEftPayment, setOrderStatus } from "@/server/orders/lifecycle";
import { refundOrder } from "@/server/payments/refunds";
import { updateSetting } from "@/server/settings/service";
import { getDeliveryOptions } from "@/server/shipping/options";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { actor, randomKey, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;
const ORDERS_URL = "https://business.operandis.co.za/api/v1/businesses/b1/stores/s1/ingest/orders";
const PUSH_KEY = "myb_test_push_key_1234";

/** Exactly the fields Operandis accepts; it rejects a request with any other. */
const ORDER_KEYS = [
  "created_at",
  "currency",
  "customer",
  "discount",
  "id",
  "items",
  "number",
  "refunded",
  "shipping",
  "status",
  "subtotal",
  "tax",
  "total",
  "updated_at",
];
const ITEM_KEYS = ["name", "quantity", "sku", "total", "unit_price"];
const PRODUCT_KEYS = ["id", "name", "price", "sku", "status", "stock_quantity"];

const address = {
  firstName: "Thandi",
  lastName: "Mokoena",
  phone: "0821234567",
  line1: "12 Church Street",
  city: "Pretoria",
  province: "Gauteng" as const,
  postalCode: "0002",
};

const job = { id: 1, type: "", payload: {}, attempts: 1, maxAttempts: 8 } satisfies ClaimedJob;

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = randomKey();
  process.env.APP_URL = "https://shop.example";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
  resetEnvCache();
  resetKeyringCache();
});

const enable = (enabled = true) =>
  db.transaction((tx) =>
    saveIntegration(tx, actor, "operandis", {
      enabled,
      publicConfig: { ordersUrl: ORDERS_URL },
      secrets: { pushKey: PUSH_KEY },
    }),
  );

async function placeOrder(quantity = 2) {
  const tee = await makeTee(db, {}, 10);
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity });
  const cart = (await loadCart(db, cartId))!;
  const door = (await getDeliveryOptions(db, cart, address)).find((o) => o.method === "pudo_door")!;
  return db.transaction((tx) =>
    createOrderFromCart(tx, cartId, {
      email: "thandi@example.com",
      phone: "0821234567",
      firstName: "Thandi",
      lastName: "Mokoena",
      address,
      quoteId: door.quoteId,
      paymentMethod: "eft",
      acceptTerms: true,
    }),
  );
}

const queued = async (type: string) =>
  (await db.select().from(T.jobs).where(eq(T.jobs.type, type))).map(
    (j) => j.payload as Record<string, unknown>,
  );

const ok = (received: number) =>
  new Response(JSON.stringify({ received, saved: received, new: received, changed: 0, problems: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

interface SentRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, Record<string, unknown>[]>;
}

function sent(fetchMock: ReturnType<typeof vi.spyOn>): SentRequest[] {
  return fetchMock.mock.calls.map((c: unknown[]) => {
    const init = c[1] as RequestInit;
    return {
      url: String(c[0]),
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, Record<string, unknown>[]>,
    };
  });
}

describe("operandis mapping", () => {
  it("writes cents as rand strings without floats", () => {
    expect(rand(115_000)).toBe("1150.00");
    expect(rand(5)).toBe("0.05");
    expect(rand(0)).toBe("0.00");
    expect(rand(1_999)).toBe("19.99");
  });

  it("maps order and payment status to the five Operandis knows", () => {
    expect(operandisStatus({ status: "pending_payment", paymentStatus: "unpaid" })).toBe("pending");
    expect(operandisStatus({ status: "awaiting_eft", paymentStatus: "unpaid" })).toBe("pending");
    expect(operandisStatus({ status: "processing", paymentStatus: "paid" })).toBe("paid");
    expect(operandisStatus({ status: "delivered", paymentStatus: "paid" })).toBe("paid");
    expect(operandisStatus({ status: "cancelled", paymentStatus: "unpaid" })).toBe("cancelled");
    expect(operandisStatus({ status: "delivered", paymentStatus: "partially_refunded" })).toBe(
      "partially_refunded",
    );
    expect(operandisStatus({ status: "cancelled", paymentStatus: "refunded" })).toBe("refunded");
  });

  it("derives the products address and refuses anything else", () => {
    expect(operandisUrls(`${ORDERS_URL}/`)).toEqual({
      orders: ORDERS_URL,
      products: ORDERS_URL.replace(/orders$/, "products"),
    });
    expect(() => operandisUrls("http://business.operandis.co.za/ingest/orders")).toThrow(/https/);
    expect(() => operandisUrls("https://business.operandis.co.za/ingest/products")).toThrow();
  });

  it("sends stock only for tracked variants, and never below zero", () => {
    const p = { title: "Tee", status: "active" } as Parameters<typeof toOperandisProduct>[0];
    const v = {
      id: "v1",
      sku: "T-S",
      title: "S",
      priceCents: 35_000,
      active: true,
      stockMode: "tracked",
      onHand: 2,
      reserved: 3,
    } as Parameters<typeof toOperandisProduct>[1];
    expect(toOperandisProduct(p, v, 2)).toEqual({
      id: "v1",
      name: "Tee (S)",
      sku: "T-S",
      price: "350.00",
      status: "active",
      stock_quantity: 0,
    });
    expect(toOperandisProduct(p, { ...v, stockMode: "made_to_order" }, 1)).not.toHaveProperty(
      "stock_quantity",
    );
    expect(toOperandisProduct(p, { ...v, active: false }, 1).status).toBe("archived");
  });
});

describe("operandis sync", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await resetTables(db, [
      ...COMMERCE_TABLES,
      "integration_configs",
      "jobs",
      "api_call_log",
      "system_events",
    ]);
    await updateSetting(db, actor, "store.eft_bank_details", {
      accountHolder: "BAC",
      bank: "FNB",
      accountNumber: "62000000000",
      branchCode: "250655",
      accountType: "Cheque",
    });
    fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String((init as RequestInit).body));
      return ok((body.orders ?? body.products).length);
    });
  });
  afterEach(() => fetchMock.mockRestore());

  it("checks the address when saving", async () => {
    await expect(
      db.transaction((tx) =>
        saveIntegration(tx, actor, "operandis", {
          enabled: false,
          publicConfig: { ordersUrl: "http://business.operandis.co.za/ingest/orders" },
          secrets: {},
        }),
      ),
    ).rejects.toThrow(IntegrationInputError);
    await expect(
      db.transaction((tx) =>
        saveIntegration(tx, actor, "operandis", {
          enabled: false,
          publicConfig: { ordersUrl: ORDERS_URL.replace(/orders$/, "products") },
          secrets: {},
        }),
      ),
    ).rejects.toThrow(IntegrationInputError);
  });

  it("queues nothing while switched off", async () => {
    await enable(false);
    await placeOrder();
    expect(await queued("operandis.orders")).toEqual([]);
    expect(await queued("operandis.backfill")).toEqual([]);
  });

  it("queues the history and catalogue once, when switched on", async () => {
    await enable(false);
    await enable(true);
    await enable(true);
    expect(await queued("operandis.backfill")).toHaveLength(1);
    expect(await queued("operandis.products")).toHaveLength(1);
  });

  it("sends each order change with exactly the fields Operandis accepts", async () => {
    await enable();
    const order = await placeOrder(2);
    const jobs = await queued("operandis.orders");
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((j) => (j.orderIds as string[]).includes(order.orderId))).toBe(true);

    await pushOrders(db, [order.orderId]);
    const [call] = sent(fetchMock);
    expect(call!.url).toBe(ORDERS_URL);
    expect(call!.headers.authorization).toBe(`Bearer ${PUSH_KEY}`);
    const o = call!.body.orders![0]!;
    expect(Object.keys(o).sort()).toEqual(ORDER_KEYS);
    const [row] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o).toMatchObject({
      id: order.orderId,
      number: row!.number,
      status: "pending",
      currency: "ZAR",
      total: rand(row!.totalCents),
      shipping: rand(row!.shippingCents),
      customer: { name: "Thandi Mokoena", email: "thandi@example.com" },
    });
    const items = o.items as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0]!).sort()).toEqual(ITEM_KEYS);
    expect(items[0]).toMatchObject({ quantity: 2, unit_price: "350.00", total: "700.00" });

    // The push key never reaches the call log.
    const logs = await db.select().from(T.apiCallLog);
    expect(JSON.stringify(logs)).not.toContain(PUSH_KEY);
    expect((await getIntegrationView(db, "operandis")).lastSuccessAt).not.toBeNull();
  });

  it("follows the order through payment and refund", async () => {
    await enable();
    const order = await placeOrder(1);
    await confirmEftPayment(db, actor, order.orderId, { amountCents: order.totalCents, reference: "x" });
    await pushOrders(db, [order.orderId]);
    expect(sent(fetchMock).at(-1)!.body.orders![0]!.status).toBe("paid");

    await refundOrder(db, actor, order.orderId, {
      amountCents: order.totalCents,
      reason: "Changed mind",
      method: "manual",
      manualReference: "EFT back",
      lines: [],
      restock: false,
    });
    await pushOrders(db, [order.orderId]);
    const last = sent(fetchMock).at(-1)!.body.orders![0]!;
    expect(last).toMatchObject({ status: "refunded", refunded: rand(order.totalCents) });
  });

  it("sends the erased name and email after a POPIA erasure", async () => {
    await enable();
    const order = await placeOrder(1);
    await confirmEftPayment(db, actor, order.orderId, { amountCents: order.totalCents, reference: "x" });
    await setOrderStatus(db, actor, order.orderId, "shipped");
    await setOrderStatus(db, actor, order.orderId, "delivered");
    const [row] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    await db.delete(T.jobs);

    await db.transaction((tx) => eraseCustomer(tx, actor, row!.customerId!, "admin"));
    const jobs = await queued("operandis.orders");
    expect(jobs.flatMap((j) => j.orderIds as string[])).toContain(order.orderId);
    await pushOrders(db, [order.orderId]);
    const customer = sent(fetchMock).at(-1)!.body.orders![0]!.customer as Record<string, string>;
    expect(customer.email).toMatch(/@erased\.invalid$/);
    expect(JSON.stringify(customer)).not.toContain("Thandi");
  });

  it("reports records Operandis refused without retrying, and retries a failed request", async () => {
    await enable();
    const order = await placeOrder(1);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          received: 1,
          saved: 0,
          problems: [{ index: 0, id: order.orderId, message: "total is not a number" }],
        }),
        { status: 200 },
      ),
    );
    await pushOrders(db, [order.orderId]);
    const view = await getIntegrationView(db, "operandis");
    expect(view.lastError).toMatch(/1 of 1 orders not accepted.*total is not a number/);
    expect(await db.select().from(T.systemEvents).where(eq(T.systemEvents.source, "operandis"))).toHaveLength(
      1,
    );

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: "the push key is not valid for this store" } }), {
        status: 401,
      }),
    );
    await expect(pushOrders(db, [order.orderId])).rejects.toThrow(/push key is not valid/);
    expect((await getIntegrationView(db, "operandis")).lastError).toMatch(/push key is not valid/);
  });

  it("sends every variant as a product", async () => {
    await enable();
    const tee = await makeTee(db, {}, 4);
    expect(await pushProducts(db)).toBe(2);
    const products = sent(fetchMock).at(-1)!.body.products!;
    expect(sent(fetchMock).at(-1)!.url).toBe(ORDERS_URL.replace(/orders$/, "products"));
    for (const p of products) expect(Object.keys(p).sort()).toEqual(PRODUCT_KEYS);
    expect(products.map((p) => p.sku).sort()).toEqual(tee.variants.map((v) => v.sku).sort());
    expect(products[0]).toMatchObject({ price: "350.00", status: "active", stock_quantity: 4 });
  });

  it("sends the history in pages of 200", async () => {
    await enable();
    const rows = Array.from({ length: OPERANDIS_BATCH + 5 }, (_, i) => ({
      number: `ORD-OLD-${i}`,
      accessToken: `t${i}`,
      email: `c${i}@example.com`,
      status: "delivered" as const,
      paymentStatus: "paid" as const,
      subtotalCents: 10_000,
      totalCents: 10_000,
    }));
    await db.insert(T.orders).values(rows);
    const [start] = await queued("operandis.backfill");

    await operandisBackfillJob(start, { db, job });
    expect(sent(fetchMock).at(-1)!.body.orders).toHaveLength(OPERANDIS_BATCH);
    const next = (await queued("operandis.backfill")).filter((p) => p.after);
    expect(next).toHaveLength(1);

    // A retried page queues the same next page, not a second one.
    await operandisBackfillJob(start, { db, job });
    expect((await queued("operandis.backfill")).filter((p) => p.after)).toHaveLength(1);

    await operandisBackfillJob(next[0], { db, job });
    expect(sent(fetchMock).at(-1)!.body.orders).toHaveLength(5);
    const all = new Set(sent(fetchMock).flatMap((c) => c.body.orders!.map((o) => o.id)));
    expect(all.size).toBe(OPERANDIS_BATCH + 5);
  });
});
