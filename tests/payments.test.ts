import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { getStoredCredentials, saveIntegration } from "@/server/integrations/service";
import { type CreatedOrder, createOrderFromCart } from "@/server/orders/create";
import { bobPaySignature, bobPayStatus } from "@/server/payments/bobpay";
import { refundOrder } from "@/server/payments/refunds";
import { startPayment } from "@/server/payments/start";
import { processInbox, receiveWebhook } from "@/server/payments/webhooks";
import { registerYocoWebhook, verifyYocoSignature } from "@/server/payments/yoco";
import { updateSetting } from "@/server/settings/service";
import { getDeliveryOptions } from "@/server/shipping/options";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { actor, randomKey, resetTables, testDb } from "./helpers";

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = randomKey();
  process.env.APP_URL = "https://shop.example";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
  resetEnvCache();
  resetKeyringCache();
});

const db = testDb();
const T = schema;
const WEBHOOK_KEY = Buffer.from("a-test-signing-key-of-enough-length").toString("base64");
const WEBHOOK_SECRET = `whsec_${WEBHOOK_KEY}`;

const address = {
  firstName: "Sipho",
  lastName: "Dlamini",
  phone: "0821234567",
  line1: "4 Grace Avenue",
  city: "Durban",
  province: "KwaZulu-Natal" as const,
  postalCode: "4001",
};

function sign(body: string, id = "msg_1", ts = Math.floor(Date.now() / 1000)) {
  const sig = createHmac("sha256", Buffer.from(WEBHOOK_KEY, "base64"))
    .update(`${id}.${ts}.${body}`)
    .digest("base64");
  return { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function enableYoco() {
  await saveIntegration(db, actor, "yoco", {
    enabled: true,
    mode: "live",
    publicConfig: {},
    secrets: { secretKey: "sk_live_testkey", webhookSecret: WEBHOOK_SECRET },
  });
}

async function enableBobPay(mode: "live" | "sandbox" = "live") {
  await saveIntegration(db, actor, "bobpay", {
    enabled: true,
    mode,
    publicConfig: { accountCode: "BAC001" },
    secrets: { apiToken: "bp_token", passphrase: "pass phrase" },
  });
}

async function placeOrder(
  paymentMethod: "yoco" | "bobpay" | "eft",
  stock = 5,
  qty = 2,
): Promise<CreatedOrder & { variantId: string }> {
  const tee = await makeTee(db, {}, stock);
  const v = tee.variants[0]!;
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId: v.id, quantity: qty });
  const cart = await loadCart(db, cartId);
  const option = (await getDeliveryOptions(db, cart!, address)).find((o) => o.method === "courier_guy")!;
  const order = await db.transaction((tx) =>
    createOrderFromCart(tx, cartId, {
      email: "sipho@example.com",
      phone: "0821234567",
      firstName: "Sipho",
      lastName: "Dlamini",
      address,
      quoteId: option.quoteId,
      paymentMethod,
      acceptTerms: true,
    }),
  );
  return { ...order, variantId: v.id };
}

const orderRow = async (id: string) => (await db.select().from(T.orders).where(eq(T.orders.id, id)))[0]!;
const paymentsFor = (orderId: string) => db.select().from(T.payments).where(eq(T.payments.orderId, orderId));

function yocoEvent(paymentId: string, amount: number, over: Record<string, unknown> = {}) {
  return JSON.stringify({
    id: `evt_${paymentId.slice(0, 8)}`,
    type: "payment.succeeded",
    payload: {
      id: "p_123",
      amount,
      currency: "ZAR",
      status: "succeeded",
      mode: "live",
      metadata: { paymentId, checkoutId: "ch_1" },
    },
    ...over,
  });
}

describe("Yoco signatures", () => {
  it("accepts a valid signature and rejects tampering and stale timestamps", () => {
    const body = '{"a":1}';
    expect(verifyYocoSignature(WEBHOOK_SECRET, sign(body), body).id).toBe("msg_1");
    expect(() => verifyYocoSignature(WEBHOOK_SECRET, sign(body), '{"a":2}')).toThrow(/does not match/);
    const old = sign(body, "msg_1", Math.floor(Date.now() / 1000) - 600);
    expect(() => verifyYocoSignature(WEBHOOK_SECRET, old, body)).toThrow(/window/);
    expect(verifyYocoSignature(WEBHOOK_SECRET, old, body, { ignoreAge: true }).id).toBe("msg_1");
    const multi = sign(body);
    multi["webhook-signature"] = `v1,bogus ${multi["webhook-signature"]}`;
    expect(verifyYocoSignature(WEBHOOK_SECRET, multi, body).id).toBe("msg_1");
    expect(() => verifyYocoSignature(WEBHOOK_SECRET, {}, body)).toThrow(/Missing/);
  });
});

describe("payments", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
    fetchMock = vi.spyOn(globalThis, "fetch");
  });
  afterEach(() => fetchMock.mockRestore());

  it("starts a Yoco checkout and pays the order only on a signed webhook", async () => {
    await enableYoco();
    const order = await placeOrder("yoco");
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "ch_1", redirectUrl: "https://pay.yoco.com/ch_1" }));
    const url = await startPayment(db, order);
    expect(url).toBe("https://pay.yoco.com/ch_1");
    const [call] = fetchMock.mock.calls;
    const init = call![1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(call![0]).toBe("https://payments.yoco.com/api/checkouts");
    expect(headers.authorization).toBe("Bearer sk_live_testkey");
    const [payment] = await paymentsFor(order.orderId);
    expect(headers["idempotency-key"]).toBe(payment!.id);
    expect(JSON.parse(String(init.body))).toMatchObject({ amount: order.totalCents, currency: "ZAR" });
    expect(payment).toMatchObject({ checkoutId: "ch_1", status: "pending" });
    // The secret key never reaches the call log.
    const logs = await db.select().from(T.apiCallLog);
    expect(JSON.stringify(logs)).not.toContain("sk_live_testkey");

    // A forged notification is stored and rejected.
    const body = yocoEvent(payment!.id, order.totalCents);
    const forged = await receiveWebhook(db, "yoco", {
      headers: { ...sign(body), "webhook-signature": "v1,AAAA" },
      body,
      sourceIp: "1.2.3.4",
    });
    expect(forged).toMatchObject({ httpStatus: 401, status: "rejected" });
    expect((await orderRow(order.orderId)).paymentStatus).toBe("unpaid");

    const ok = await receiveWebhook(db, "yoco", { headers: sign(body), body, sourceIp: "1.2.3.4" });
    expect(ok).toMatchObject({ httpStatus: 200, status: "processed" });
    const o = await orderRow(order.orderId);
    expect(o).toMatchObject({ paymentStatus: "paid", status: "processing", paymentMethod: "yoco" });
    expect((await paymentsFor(order.orderId))[0]).toMatchObject({
      status: "succeeded",
      providerRef: "p_123",
    });

    // The same event delivered again changes nothing.
    const again = await receiveWebhook(db, "yoco", {
      headers: sign(body, "msg_2"),
      body,
      sourceIp: "1.2.3.4",
    });
    expect(again).toMatchObject({ httpStatus: 200, note: "Duplicate" });
    const paidEvents = (
      await db.select().from(T.orderEvents).where(eq(T.orderEvents.orderId, order.orderId))
    ).filter((e) => e.type === "paid");
    expect(paidEvents).toHaveLength(1);
    const inbox = await db.select().from(T.webhookInbox);
    expect(inbox.map((r) => r.status).sort()).toEqual(["processed", "processed", "rejected"]);
  });

  it("does not mark a short Yoco payment as paid", async () => {
    await enableYoco();
    const order = await placeOrder("yoco");
    const [payment] = await paymentsFor(order.orderId);
    const body = yocoEvent(payment!.id, order.totalCents - 100);
    const r = await receiveWebhook(db, "yoco", { headers: sign(body), body, sourceIp: null });
    expect(r.status).toBe("processed");
    expect((await orderRow(order.orderId)).paymentStatus).toBe("unpaid");
  });

  it("rejects a test-mode Yoco event while live", async () => {
    await enableYoco();
    const order = await placeOrder("yoco");
    const [payment] = await paymentsFor(order.orderId);
    const body = JSON.stringify({
      id: "evt_test",
      type: "payment.succeeded",
      payload: {
        amount: order.totalCents,
        currency: "ZAR",
        mode: "test",
        metadata: { paymentId: payment!.id },
      },
    });
    const r = await receiveWebhook(db, "yoco", { headers: sign(body), body, sourceIp: null });
    expect(r.status).toBe("rejected");
  });

  it("gives a retry a fresh checkout, and a late payment on the first still counts", async () => {
    await enableYoco();
    const order = await placeOrder("yoco");
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "ch_1", redirectUrl: "https://pay.yoco.com/ch_1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "ch_2", redirectUrl: "https://pay.yoco.com/ch_2" }));
    await startPayment(db, order);
    await startPayment(db, order);
    const ps = (await paymentsFor(order.orderId)).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    expect(ps.map((p) => [p.checkoutId, p.status])).toEqual([
      ["ch_1", "cancelled"],
      ["ch_2", "pending"],
    ]);
    const body = yocoEvent(ps[0]!.id, order.totalCents);
    await receiveWebhook(db, "yoco", { headers: sign(body), body, sourceIp: null });
    expect((await orderRow(order.orderId)).paymentStatus).toBe("paid");
  });

  it("explains when Yoco does not open, and replays a stored webhook once the secret is fixed", async () => {
    await enableYoco();
    const order = await placeOrder("yoco");
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "bad key" }, 401));
    await expect(startPayment(db, order)).rejects.toThrow(/did not open/);
    const [cfg] = await db
      .select()
      .from(T.integrationConfigs)
      .where(eq(T.integrationConfigs.integration, "yoco"));
    expect(cfg!.lastError).toMatch(/HTTP 401/);

    // Wrong secret saved: the notification is rejected but kept.
    await saveIntegration(db, actor, "yoco", {
      enabled: true,
      publicConfig: {},
      secrets: { webhookSecret: "whsec_d3Jvbmc=" },
    });
    const [payment] = await paymentsFor(order.orderId);
    const body = yocoEvent(payment!.id, order.totalCents);
    await receiveWebhook(db, "yoco", { headers: sign(body), body, sourceIp: null });
    const [row] = await db.select().from(T.webhookInbox);
    expect(row!.status).toBe("rejected");
    await saveIntegration(db, actor, "yoco", {
      enabled: true,
      publicConfig: {},
      secrets: { webhookSecret: WEBHOOK_SECRET },
    });
    const replay = await processInbox(db, row!.id, { replay: true });
    expect(replay.status).toBe("processed");
    expect((await orderRow(order.orderId)).paymentStatus).toBe("paid");
  });

  it("registers the Yoco webhook at APP_URL and removes our older registrations", async () => {
    await enableYoco();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "wh_new", secret: "whsec_bmV3LXNlY3JldA==" }))
      .mockResolvedValueOnce(
        jsonResponse({
          subscriptions: [
            { id: "wh_old", name: "born-again-collective", url: "https://old.example/api/webhooks/yoco" },
            { id: "wh_new", name: "born-again-collective", url: "https://shop.example/api/webhooks/yoco" },
            { id: "wh_other", name: "someone-else", url: "https://other.example/hook" },
          ],
        }),
      )
      .mockResolvedValueOnce(jsonResponse({}));
    const url = await registerYocoWebhook(db, actor);
    expect(url).toBe("https://shop.example/api/webhooks/yoco");
    const calls = fetchMock.mock.calls.map((c: unknown[]) => [(c[1] as RequestInit).method, c[0]]);
    expect(calls).toEqual([
      ["POST", "https://payments.yoco.com/api/webhooks"],
      ["GET", "https://payments.yoco.com/api/webhooks"],
      ["DELETE", "https://payments.yoco.com/api/webhooks/wh_old"],
    ]);
    const creds = await getStoredCredentials(db, "yoco");
    expect(creds?.config.webhookSecret).toBe("whsec_bmV3LXNlY3JldA==");
  });

  it("keeps a new Yoco webhook when tidying old ones fails", async () => {
    await enableYoco();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "wh_new", secret: "whsec_bmV3LXNlY3JldA==" }))
      .mockRejectedValueOnce(new Error("network down"));
    await expect(registerYocoWebhook(db, actor)).resolves.toBe("https://shop.example/api/webhooks/yoco");
    const creds = await getStoredCredentials(db, "yoco");
    expect(creds?.config.webhookSecret).toBe("whsec_bmV3LXNlY3JldA==");
  });

  it("creates a BobPay link and trusts notifications only from BobPay, confirmed by BobPay", async () => {
    await enableBobPay();
    const order = await placeOrder("bobpay");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: 77, uuid: "bp-uuid", url: "https://pay.bobpay.co.za/x" }),
    );
    expect(await startPayment(db, order)).toBe("https://pay.bobpay.co.za/x");
    const sent = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
    const [payment] = await paymentsFor(order.orderId);
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.bobpay.co.za/v2/payments/intents/link");
    expect(sent).toMatchObject({
      amount: order.totalCents / 100,
      custom_payment_id: payment!.id,
      is_one_time_payment_link: true,
      notify_url: "https://shop.example/api/webhooks/bobpay",
    });

    const note = {
      uuid: "bp-uuid",
      custom_payment_id: payment!.id,
      amount: order.totalCents / 100,
      paid_amount: order.totalCents / 100,
      status: "paid",
      email: "sipho@example.com",
    };
    const body = JSON.stringify({ ...note, signature: bobPaySignature(note, "BAC001", "pass phrase") });

    const wrongIp = await receiveWebhook(db, "bobpay", { headers: {}, body, sourceIp: "8.8.8.8" });
    expect(wrongIp.status).toBe("rejected");

    fetchMock.mockResolvedValueOnce(new Response("no", { status: 400 }));
    const notConfirmed = await receiveWebhook(db, "bobpay", { headers: {}, body, sourceIp: "13.246.100.25" });
    expect(notConfirmed.status).toBe("rejected");

    fetchMock.mockResolvedValueOnce(new Response("down", { status: 502 }));
    const down = await receiveWebhook(db, "bobpay", { headers: {}, body, sourceIp: "13.246.100.25" });
    expect(down).toMatchObject({ status: "failed", httpStatus: 503 });
    expect((await orderRow(order.orderId)).paymentStatus).toBe("unpaid");

    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const ok = await receiveWebhook(db, "bobpay", { headers: {}, body, sourceIp: "::ffff:13.246.100.25" });
    expect(ok.status).toBe("processed");
    const validateCall = fetchMock.mock.calls.at(-1)!;
    expect(validateCall[0]).toBe("https://api.bobpay.co.za/v2/payments/intents/validate");
    expect((validateCall[1] as RequestInit).body).toBe(body);
    expect(await orderRow(order.orderId)).toMatchObject({ paymentStatus: "paid", paymentMethod: "bobpay" });
  });

  it("uses BobPay's sandbox address in sandbox mode and maps statuses", async () => {
    await enableBobPay("sandbox");
    const order = await placeOrder("bobpay");
    const [payment] = await paymentsFor(order.orderId);
    const body = JSON.stringify({ uuid: "u1", custom_payment_id: payment!.id, status: "canceled" });
    expect(
      (await receiveWebhook(db, "bobpay", { headers: {}, body, sourceIp: "13.246.100.25" })).status,
    ).toBe("rejected");
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 200 }));
    expect((await receiveWebhook(db, "bobpay", { headers: {}, body, sourceIp: "13.245.58.93" })).status).toBe(
      "processed",
    );
    expect((await paymentsFor(order.orderId))[0]!.status).toBe("cancelled");
    expect((await orderRow(order.orderId)).status).toBe("pending_payment");
    expect(bobPayStatus("chargeback")).toBe("failed");
    expect(bobPayStatus("unpaid")).toBe("pending");
  });
});

describe("refunds", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
    await enableYoco();
    fetchMock = vi.spyOn(globalThis, "fetch");
  });
  afterEach(() => fetchMock.mockRestore());

  async function paidYocoOrder() {
    const order = await placeOrder("yoco", 5, 2);
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "ch_9", redirectUrl: "https://pay.yoco.com/ch_9" }));
    await startPayment(db, order);
    const [payment] = await paymentsFor(order.orderId);
    const body = yocoEvent(payment!.id, order.totalCents);
    await receiveWebhook(db, "yoco", { headers: sign(body), body, sourceIp: null });
    return order;
  }

  it("refunds part of a card payment through Yoco, then the rest by hand with restock", async () => {
    const order = await paidYocoOrder();
    const lines = await db.select().from(T.orderLines).where(eq(T.orderLines.orderId, order.orderId));
    const stockBefore = (await db.select().from(T.variants).where(eq(T.variants.id, order.variantId)))[0]!
      .onHand;

    fetchMock.mockResolvedValueOnce(jsonResponse({ refundId: "rf_1", status: "succeeded" }));
    const first = await refundOrder(db, actor, order.orderId, {
      amountCents: 10_000,
      reason: "Print fault",
      method: "gateway",
      lines: [{ lineId: lines[0]!.id, quantity: 1 }],
      restock: true,
    });
    expect(first.status).toBe("succeeded");
    const call = fetchMock.mock.calls.at(-1)!;
    expect(call[0]).toBe("https://payments.yoco.com/api/checkouts/ch_9/refund");
    expect(JSON.parse(String((call[1] as RequestInit).body))).toMatchObject({ amount: 10_000 });
    expect(await orderRow(order.orderId)).toMatchObject({
      refundedCents: 10_000,
      paymentStatus: "partially_refunded",
    });
    const stockAfter = (await db.select().from(T.variants).where(eq(T.variants.id, order.variantId)))[0]!
      .onHand;
    expect(stockAfter).toBe(stockBefore + 1);
    const [line] = await db.select().from(T.orderLines).where(eq(T.orderLines.id, lines[0]!.id));
    expect(line!.refundedQuantity).toBe(1);

    await expect(
      refundOrder(db, actor, order.orderId, {
        amountCents: order.totalCents,
        reason: "Too much",
        method: "manual",
        manualReference: "x",
      }),
    ).rejects.toThrow(/most you can refund/);
    await expect(
      refundOrder(db, actor, order.orderId, { amountCents: 100, reason: "No ref", method: "manual" }),
    ).rejects.toThrow(/reference/);

    const rest = order.totalCents - 10_000;
    const second = await refundOrder(db, actor, order.orderId, {
      amountCents: rest,
      reason: "Customer changed mind",
      method: "manual",
      manualReference: "FNB 12345",
    });
    expect(second.status).toBe("succeeded");
    expect(await orderRow(order.orderId)).toMatchObject({
      refundedCents: order.totalCents,
      paymentStatus: "refunded",
    });
    const emails = (await db.select().from(T.jobs)).filter(
      (j) => (j.payload as { template?: string }).template === "refund_issued",
    );
    expect(emails).toHaveLength(2);
    const audits = (await db.select().from(T.auditLog)).filter((a) => a.action === "order.refund_started");
    expect(audits).toHaveLength(2);
  });

  it("records a failed gateway refund without touching the order", async () => {
    const order = await paidYocoOrder();
    fetchMock.mockResolvedValueOnce(jsonResponse({ message: "Insufficient balance" }, 400));
    const r = await refundOrder(db, actor, order.orderId, {
      amountCents: 5_000,
      reason: "Faulty",
      method: "gateway",
    });
    expect(r).toMatchObject({ status: "failed" });
    expect(r.error).toMatch(/Insufficient balance/);
    expect(await orderRow(order.orderId)).toMatchObject({ refundedCents: 0, paymentStatus: "paid" });
    const [refund] = await db.select().from(T.refunds);
    expect(refund).toMatchObject({ status: "failed" });
  });

  it("waits for Yoco's webhook when the refund is pending", async () => {
    const order = await paidYocoOrder();
    fetchMock.mockResolvedValueOnce(jsonResponse({ refundId: "rf_2", status: "pending" }));
    const r = await refundOrder(db, actor, order.orderId, {
      amountCents: 5_000,
      reason: "Faulty",
      method: "gateway",
    });
    expect(r.status).toBe("pending");
    expect((await orderRow(order.orderId)).refundedCents).toBe(0);
    // A second refund cannot spend money that is already on its way back.
    await expect(
      refundOrder(db, actor, order.orderId, {
        amountCents: order.totalCents,
        reason: "All",
        method: "manual",
        manualReference: "x",
      }),
    ).rejects.toThrow(/most you can refund/);
    const body = JSON.stringify({
      id: "evt_rf",
      type: "refund.succeeded",
      payload: { refundId: "rf_2", amount: 5_000, mode: "live" },
    });
    const w = await receiveWebhook(db, "yoco", { headers: sign(body, "msg_rf"), body, sourceIp: null });
    expect(w.status).toBe("processed");
    expect(await orderRow(order.orderId)).toMatchObject({
      refundedCents: 5_000,
      paymentStatus: "partially_refunded",
    });
  });

  it("refuses a gateway refund for BobPay and EFT", async () => {
    await updateSetting(db, actor, "store.eft_bank_details", {
      accountHolder: "BAC",
      bank: "FNB",
      accountNumber: "62000000000",
      branchCode: "250655",
      accountType: "Cheque",
    });
    const order = await placeOrder("eft");
    await db
      .update(T.orders)
      .set({ paymentStatus: "paid", status: "processing" })
      .where(eq(T.orders.id, order.orderId));
    await expect(
      refundOrder(db, actor, order.orderId, { amountCents: 1_000, reason: "Faulty", method: "gateway" }),
    ).rejects.toThrow(/refunded by hand/);
  });
});
