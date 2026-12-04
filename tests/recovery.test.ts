import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { signLink, verifyLink } from "@/server/crypto/links";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { saveIntegration } from "@/server/integrations/service";
import { whatsappMessage } from "@/server/messaging/messages";
import { verifySubscription, whatsappJob, whatsappNumber } from "@/server/messaging/whatsapp";
import { sendEmailJob } from "@/server/notifications/handler";
import { createOrderFromCart } from "@/server/orders/create";
import { expireOrder, markOrderPaid } from "@/server/orders/lifecycle";
import { receiveWebhook } from "@/server/payments/webhooks";
import {
  cartLinks,
  listAbandonedCarts,
  recoveryOverview,
  recoverySweep,
  stopCartReminders,
} from "@/server/recovery/service";
import { updateSetting } from "@/server/settings/service";
import { getDeliveryOptions } from "@/server/shipping/options";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { actor, randomKey, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;
const job = { id: 1, type: "x", payload: {}, attempts: 1, maxAttempts: 8 };
const MIN = 60_000;

const address = {
  firstName: "Thandi",
  lastName: "Mokoena",
  phone: "0821234567",
  line1: "12 Church Street",
  city: "Pretoria",
  province: "Gauteng" as const,
  postalCode: "0002",
};

async function bag(contact: Partial<typeof T.carts.$inferInsert> = {}) {
  const tee = await makeTee(db);
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: 2 });
  await db
    .update(T.carts)
    .set({ email: "thandi@example.com", firstName: "Thandi", phone: "082 123 4567", ...contact })
    .where(eq(T.carts.id, cartId));
  return cartId;
}

const jobsOf = (type: string) => db.select().from(T.jobs).where(eq(T.jobs.type, type));
const cartRow = async (id: string) => (await db.select().from(T.carts).where(eq(T.carts.id, id)))[0]!;
const later = (minutes: number) => new Date(Date.now() + minutes * MIN);

async function enableWhatsApp(extra: Record<string, string> = {}) {
  await saveIntegration(db, actor, "whatsapp", {
    enabled: true,
    publicConfig: { phoneNumberId: "1234567890", abandonedCartTemplate: "bag_reminder", ...extra },
    secrets: {
      accessToken: "EAAG-secret-token",
      appSecret: "app-secret-value",
      verifyToken: "verify-me-123",
    },
  });
}

async function enableResend() {
  await saveIntegration(db, actor, "resend", {
    enabled: true,
    publicConfig: { fromAddress: "orders@shop.example" },
    secrets: { apiKey: "re_secret_123456" },
  });
}

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = randomKey();
  process.env.APP_URL = "https://shop.example";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
  resetEnvCache();
  resetKeyringCache();
});

describe("abandoned bag reminders", () => {
  beforeEach(() => resetTables(db, COMMERCE_TABLES));
  afterEach(() => vi.unstubAllGlobals());

  it("emails at each delay, and only the latest when several are due", async () => {
    const id = await bag();
    expect(await recoverySweep(db, later(30))).toBe(0);
    expect(await recoverySweep(db, later(61))).toBe(1);
    expect(await recoverySweep(db, later(62))).toBe(0);
    let jobs = await jobsOf("notify.email");
    expect(jobs.map((j) => j.payload)).toEqual([{ template: "abandoned_cart_1", cartId: id }]);
    expect(await cartRow(id)).toMatchObject({ recoveryStage: 1 });

    expect(await recoverySweep(db, later(24 * 60 + 1))).toBe(1);
    jobs = await jobsOf("notify.email");
    expect(jobs.at(-1)!.payload).toEqual({ template: "abandoned_cart_2", cartId: id });

    // A second bag whose reminders were missed while the worker was down gets just the last one.
    await resetTables(db, COMMERCE_TABLES);
    const missed = await bag();
    expect(await recoverySweep(db, later(25 * 60))).toBe(1);
    expect((await jobsOf("notify.email")).map((j) => j.payload)).toEqual([
      { template: "abandoned_cart_2", cartId: missed },
    ]);
    expect(await recoverySweep(db, later(26 * 60))).toBe(0);
  });

  it("leaves alone bags with no email, opted out, too old, bought, or with reminders off", async () => {
    await bag({ email: "" });
    const stopped = await bag({ email: "stop@example.com" });
    expect(await stopCartReminders(db, stopped, "not-a-real-token-not-a-real-tok")).toBe(false);
    expect(await stopCartReminders(db, stopped, signLink("cart", stopped))).toBe(true);
    expect(await recoverySweep(db, later(61))).toBe(0);
    expect(await recoverySweep(db, later(5 * 24 * 60))).toBe(0);

    await resetTables(db, COMMERCE_TABLES);
    await bag();
    await updateSetting(db, actor, "recovery.abandoned_cart", {
      enabled: false,
      emailDelaysMinutes: [60],
      whatsappEnabled: false,
      whatsappDelayMinutes: 60,
    });
    expect(await recoverySweep(db, later(61))).toBe(0);
  });

  it("stops when the customer orders some other way", async () => {
    const id = await bag();
    await db.insert(T.orders).values({
      number: "ORD-1",
      accessToken: "t",
      email: "Thandi@Example.com",
      status: "processing",
      paymentStatus: "paid",
      subtotalCents: 1,
      shippingCents: 0,
      discountCents: 0,
      taxCents: 0,
      totalCents: 1,
    } as typeof T.orders.$inferInsert);
    expect(await recoverySweep(db, later(61))).toBe(0);
    expect((await cartRow(id)).recoveryStage).toBe(2);
  });

  it("renders the email with signed links and always offers a way to stop", async () => {
    await enableResend();
    const id = await bag();
    // The owner edited the template and removed the stop link.
    await db
      .insert(T.notificationTemplates)
      .values({ key: "abandoned_cart_1", subject: "Come back {{firstName}}", body: "Your bag: {{cartUrl}}" });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "m1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendEmailJob({ template: "abandoned_cart_1", cartId: id }, { db, job });
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    const links = cartLinks(id);
    expect(sent.to).toEqual(["thandi@example.com"]);
    expect(sent.subject).toBe("Come back Thandi");
    expect(sent.text).toContain(links.cartUrl);
    expect(sent.text).toContain(`No more reminders about this bag: ${links.optOutUrl}`);
    const [log] = await db.select().from(T.notificationsLog);
    expect(log).toMatchObject({ status: "sent", relatedType: "cart", relatedId: id });

    // Bought in the meantime: nothing is sent.
    await db.update(T.carts).set({ status: "converted" }).where(eq(T.carts.id, id));
    await sendEmailJob({ template: "abandoned_cart_1", cartId: id }, { db, job });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("signs links per bag", () => {
    const t = signLink("cart", "a");
    expect(verifyLink("cart", "a", t)).toBe(true);
    expect(verifyLink("cart", "b", t)).toBe(false);
    expect(verifyLink("other", "a", t)).toBe(false);
    expect(verifyLink("cart", "a", null)).toBe(false);
  });

  it("reopens the bag when a card checkout expires unpaid, then reminds and counts the recovery", async () => {
    await updateSetting(db, actor, "shipping.pickup", {
      enabled: true,
      address: "1 Studio Lane",
      hours: "9 to 5",
    });
    await saveIntegration(db, actor, "yoco", {
      enabled: true,
      publicConfig: {},
      secrets: { secretKey: "sk_live_x", webhookSecret: "whsec_x" },
    });
    const id = await bag();
    const cart = (await loadCart(db, id))!;
    const quote = (await getDeliveryOptions(db, cart, address)).find((o) => o.method === "courier_guy")!;
    const input = {
      email: "thandi@example.com",
      phone: "0821234567",
      firstName: "Thandi",
      lastName: "Mokoena",
      address,
      quoteId: quote.quoteId,
      paymentMethod: "yoco" as const,
      acceptTerms: true as const,
    };
    const order = await db.transaction((tx) => createOrderFromCart(tx, id, input));
    expect((await cartRow(id)).status).toBe("converted");
    expect(await db.transaction((tx) => expireOrder(tx, order.orderId, later(24 * 60)))).toBe(true);
    const reopened = await cartRow(id);
    expect(reopened).toMatchObject({ status: "active", convertedOrderId: null });
    expect(await recoverySweep(db, later(61))).toBe(1);
    // The sweep ran on a simulated clock; place the reminder before the real order below.
    await db
      .update(T.carts)
      .set({ recoveryLastSentAt: new Date(Date.now() - MIN) })
      .where(eq(T.carts.id, id));

    // The customer comes back through the link and pays.
    const again = (await loadCart(db, id))!;
    const quote2 = (await getDeliveryOptions(db, again, address)).find((o) => o.method === "courier_guy")!;
    const paid = await db.transaction((tx) =>
      createOrderFromCart(tx, id, { ...input, quoteId: quote2.quoteId }),
    );
    await db.transaction((tx) =>
      markOrderPaid(tx, paid.orderId, { method: "yoco", providerRef: "ch_1", amountCents: paid.totalCents }),
    );
    const overview = await recoveryOverview(db, 30, later(70));
    expect(overview).toMatchObject({ reminded: 1, recovered: 1, recoveredCents: paid.totalCents });
    const [row] = await listAbandonedCarts(db, "recovered");
    expect(row?.order?.paid).toBe(true);
  });
});

describe("WhatsApp", () => {
  beforeEach(() => resetTables(db, COMMERCE_TABLES));
  afterEach(() => vi.unstubAllGlobals());

  it("normalises South African numbers", () => {
    expect(whatsappNumber("082 123 4567")).toBe("27821234567");
    expect(whatsappNumber("+27 82 123 4567")).toBe("27821234567");
    expect(whatsappNumber("27821234567")).toBe("27821234567");
    expect(whatsappNumber("0044 7700 900123")).toBe("447700900123");
    expect(whatsappNumber("12345")).toBeNull();
  });

  it("sends one template reminder to opted-in shoppers only, once configured", async () => {
    const optedIn = await bag({ whatsappOptIn: true });
    await bag({ email: "b@example.com", whatsappOptIn: false });
    await recoverySweep(db, later(61));
    expect(await jobsOf("notify.whatsapp")).toHaveLength(0);

    await resetTables(db, COMMERCE_TABLES);
    await enableWhatsApp();
    const id = await bag({ whatsappOptIn: true });
    await bag({ email: "b@example.com", whatsappOptIn: false });
    await recoverySweep(db, later(61));
    await recoverySweep(db, later(120));
    const jobs = await jobsOf("notify.whatsapp");
    expect(jobs.map((j) => j.payload)).toEqual([{ kind: "abandoned_cart", cartId: id }]);
    expect(optedIn).not.toBe(id);

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] })));
    vi.stubGlobal("fetch", fetchMock);
    await whatsappJob(whatsappMessage)(jobs[0]!.payload, { db, job });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v23.0/1234567890/messages");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ to: "27821234567", type: "template", template: { name: "bag_reminder" } });
    expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual([
      "Thandi",
      cartLinks(id).cartUrl,
    ]);
    const [log] = await db.select().from(T.notificationsLog);
    expect(log).toMatchObject({ channel: "whatsapp", status: "sent", providerMessageId: "wamid.1" });
    const [call] = await db.select().from(T.apiCallLog);
    expect(JSON.stringify(call)).not.toContain("EAAG-secret-token");
  });

  it("opts a number out when the customer replies STOP, and only with a valid signature", async () => {
    await enableWhatsApp();
    const id = await bag({ whatsappOptIn: true });
    const [customer] = await db
      .insert(T.customers)
      .values({ email: "thandi@example.com", phone: "082 123 4567", whatsappOptIn: true })
      .returning();
    const payload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                messages: [{ id: "wamid.in1", from: "27821234567", type: "text", text: { body: "Stop" } }],
              },
            },
          ],
        },
      ],
    });
    const sign = (secret: string) => `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
    const bad = await receiveWebhook(db, "whatsapp", {
      headers: { "x-hub-signature-256": sign("wrong") },
      body: payload,
      sourceIp: null,
    });
    expect(bad.httpStatus).toBe(401);
    const ok = await receiveWebhook(db, "whatsapp", {
      headers: { "x-hub-signature-256": sign("app-secret-value") },
      body: payload,
      sourceIp: null,
    });
    expect(ok.httpStatus).toBe(200);
    expect(
      (await db.select().from(T.customers).where(eq(T.customers.id, customer!.id)))[0]!.whatsappOptIn,
    ).toBe(false);
    expect((await cartRow(id)).whatsappOptIn).toBe(false);
    const consents = await db.select().from(T.consents);
    expect(consents).toMatchObject([{ kind: "whatsapp", granted: false, source: "whatsapp" }]);
    // Meta delivering the same message again changes nothing.
    const again = await receiveWebhook(db, "whatsapp", {
      headers: { "x-hub-signature-256": sign("app-secret-value") },
      body: payload,
      sourceIp: null,
    });
    expect(again.note).toBe("Duplicate");
    expect(await db.select().from(T.consents)).toHaveLength(1);
  });

  it("answers Meta's verification only with the right token", async () => {
    await enableWhatsApp();
    const q = (token: string) =>
      new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": "42" });
    expect(await verifySubscription(db, q("verify-me-123"))).toBe("42");
    expect(await verifySubscription(db, q("verify-me-124"))).toBeNull();
  });
});
