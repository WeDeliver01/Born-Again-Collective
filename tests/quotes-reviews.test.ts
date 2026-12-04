import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { saveTemplate, unknownVariables } from "@/server/notifications/admin";
import { loadTemplate } from "@/server/notifications/email";
import { createOrderFromCart } from "@/server/orders/create";
import { confirmEftPayment } from "@/server/orders/lifecycle";
import { chooseQuotePayment, createQuoteOrder, submitQuoteRequest } from "@/server/quotes/service";
import { moderateReview, productReviews, reviewableLines, submitReview } from "@/server/reviews/service";
import { updateSetting } from "@/server/settings/service";
import { getDeliveryOptions } from "@/server/shipping/options";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;

const address = {
  firstName: "Thandi",
  lastName: "Mokoena",
  phone: "0821234567",
  line1: "12 Church Street",
  city: "Pretoria",
  province: "Gauteng" as const,
  postalCode: "0002",
};

const request = {
  name: "Thandi Mokoena",
  email: "Thandi@Example.com",
  phone: "082 123 4567",
  organisation: "Grace Fellowship",
  items: [{ description: "Youth camp tees", quantity: 40, sizes: "20 M, 20 L" }],
};

async function variantRow(id: string) {
  return (await db.select().from(T.variants).where(eq(T.variants.id, id)))[0]!;
}

beforeEach(async () => {
  await resetTables(db, COMMERCE_TABLES);
  await updateSetting(db, actor, "store.eft_bank_details", {
    accountHolder: "BAC",
    bank: "FNB",
    accountNumber: "62000000000",
    branchCode: "250655",
    accountType: "Cheque",
  });
});

describe("bulk quotes", () => {
  it("records a request and emails the customer and the store", async () => {
    const q = await db.transaction((tx) => submitQuoteRequest(tx, request));
    expect(q.number).toMatch(/^QR-\d{6}-\d{4}$/);
    const [row] = await db.select().from(T.quoteRequests).where(eq(T.quoteRequests.id, q.id));
    expect(row).toMatchObject({ email: "thandi@example.com", status: "new" });
    const jobs = await db.select().from(T.jobs).where(eq(T.jobs.type, "notify.email"));
    expect(jobs.map((j) => (j.payload as { template: string }).template).sort()).toEqual([
      "admin_quote_request",
      "quote_received",
    ]);
    await expect(submitQuoteRequest(db, { ...request, neededBy: "2000-01-01" })).rejects.toMatchObject({
      fieldErrors: { neededBy: expect.any(String) },
    });
  });

  it("turns a quote into an order at agreed prices, holds stock, and accepts on payment", async () => {
    const tee = await makeTee(db, {}, 50);
    const variantId = tee.variants[0]!.id;
    const q = await submitQuoteRequest(db, request);
    const created = await db.transaction((tx) =>
      createQuoteOrder(tx, actor, q.id, {
        lines: [
          { variantId, quantity: 40, unitPriceCents: 25_000 },
          { description: "Screen setup", quantity: 1, unitPriceCents: 35_000 },
        ],
        delivery: "courier_guy",
        shippingCents: 15_000,
        address,
        note: "",
      }),
    );
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, created.orderId));
    expect(o).toMatchObject({
      status: "pending_payment",
      source: "quote",
      quoteRequestId: q.id,
      paymentMethod: null,
      totalCents: 40 * 25_000 + 35_000 + 15_000,
      email: "thandi@example.com",
    });
    expect(o!.expiresAt).toBeInstanceOf(Date);
    expect((await variantRow(variantId)).reserved).toBe(40);
    const [qr] = await db.select().from(T.quoteRequests).where(eq(T.quoteRequests.id, q.id));
    expect(qr).toMatchObject({ status: "quoted", orderId: created.orderId });

    // Not enough stock left for a second quote of 40.
    const q2 = await submitQuoteRequest(db, { ...request, email: "other@example.com" });
    await expect(
      db.transaction((tx) =>
        createQuoteOrder(tx, actor, q2.id, {
          lines: [{ variantId, quantity: 40, unitPriceCents: 25_000 }],
          delivery: "courier_guy",
          shippingCents: 0,
          address,
        }),
      ),
    ).rejects.toThrow(/Only 10 of/);

    expect(await db.transaction((tx) => chooseQuotePayment(tx, created.orderId, "eft"))).toBe("eft");
    await expect(chooseQuotePayment(db, created.orderId, "eft")).rejects.toThrow(/no longer waiting/);
    await db.transaction((tx) =>
      confirmEftPayment(tx, actor, created.orderId, {
        amountCents: o!.totalCents,
        reference: created.number,
      }),
    );
    const [paid] = await db.select().from(T.quoteRequests).where(eq(T.quoteRequests.id, q.id));
    expect(paid!.status).toBe("accepted");
  });

  it("refuses collection without a studio address, and a card method that is off", async () => {
    const q = await submitQuoteRequest(db, request);
    await expect(
      createQuoteOrder(db, actor, q.id, {
        lines: [{ description: "Custom banner", quantity: 1, unitPriceCents: 90_000 }],
        delivery: "pickup",
        shippingCents: 0,
        address: null,
      }),
    ).rejects.toThrow(/studio address/);
    const created = await db.transaction((tx) =>
      createQuoteOrder(tx, actor, q.id, {
        lines: [{ description: "Custom banner", quantity: 1, unitPriceCents: 90_000 }],
        delivery: "courier_guy",
        shippingCents: 10_000,
        address,
      }),
    );
    await expect(chooseQuotePayment(db, created.orderId, "yoco")).rejects.toThrow(/not available/);
  });
});

async function deliveredOrder() {
  const tee = await makeTee(db);
  const cartId = await ensureCart(db, null, null);
  await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: 1 });
  await addToCart(db, cartId, { variantId: tee.variants[1]?.id ?? tee.variants[0]!.id, quantity: 1 });
  const cart = await loadCart(db, cartId);
  const courier = (await getDeliveryOptions(db, cart!, address)).find((o) => o.method === "courier_guy")!;
  const placed = await db.transaction((tx) =>
    createOrderFromCart(
      tx,
      cartId,
      {
        email: "thandi@example.com",
        phone: "0821234567",
        firstName: "Thandi",
        lastName: "Mokoena",
        address,
        quoteId: courier.quoteId,
        paymentMethod: "eft",
        acceptTerms: true,
      },
      {},
    ),
  );
  const order = async () => (await db.select().from(T.orders).where(eq(T.orders.id, placed.orderId)))[0]!;
  return { tee, order, orderId: placed.orderId };
}

const goodReview = {
  rating: 5,
  title: "Beautiful",
  body: "Lovely fabric and the print is crisp.",
  name: "Thandi M",
};

describe("reviews", () => {
  it("only after the order arrives, one per product, pending until approved", async () => {
    const { tee, order, orderId } = await deliveredOrder();
    const lines = await reviewableLines(db, await order());
    expect(lines).toHaveLength(1); // two sizes of one product: one review
    await expect(submitReview(db, await order(), lines[0]!.id, goodReview)).rejects.toThrow(
      /once it has reached you/,
    );

    await db.update(T.orders).set({ status: "delivered" }).where(eq(T.orders.id, orderId));
    await expect(
      submitReview(db, await order(), lines[0]!.id, { ...goodReview, body: "short" }),
    ).rejects.toMatchObject({ fieldErrors: { body: expect.any(String) } });
    const r = await submitReview(db, await order(), lines[0]!.id, goodReview);
    expect(r.status).toBe("pending");
    await expect(submitReview(db, await order(), lines[0]!.id, goodReview)).rejects.toThrow(
      /already reviewed/,
    );
    expect((await productReviews(db, tee.id)).count).toBe(0);

    await db.transaction((tx) => moderateReview(tx, actor, r.id, "approved"));
    const shown = await productReviews(db, tee.id);
    expect(shown).toMatchObject({ count: 1, average: 5 });
    expect(shown.reviews[0]).toMatchObject({ name: "Thandi M", verified: true });
    const logged = await db
      .select()
      .from(T.auditLog)
      .where(and(eq(T.auditLog.entityType, "review"), eq(T.auditLog.entityId, r.id)));
    expect(logged.map((l) => l.action)).toEqual(["review.approve"]);
  });

  it("auto-approves at or above the configured rating", async () => {
    const { order, orderId } = await deliveredOrder();
    await db.update(T.orders).set({ status: "shipped" }).where(eq(T.orders.id, orderId));
    await updateSetting(db, actor, "reviews.moderation", { autoApprove: true, minRatingToAutoApprove: 4 });
    const [line] = await reviewableLines(db, await order());
    expect((await submitReview(db, await order(), line!.id, { ...goodReview, rating: 4 })).status).toBe(
      "approved",
    );
  });

  it("keeps low ratings for a person to check even with auto-approve on", async () => {
    const { order, orderId } = await deliveredOrder();
    await db.update(T.orders).set({ status: "collected" }).where(eq(T.orders.id, orderId));
    await updateSetting(db, actor, "reviews.moderation", { autoApprove: true, minRatingToAutoApprove: 4 });
    const [line] = await reviewableLines(db, await order());
    expect((await submitReview(db, await order(), line!.id, { ...goodReview, rating: 2 })).status).toBe(
      "pending",
    );
  });
});

describe("email wording", () => {
  it("rejects variables an email cannot fill, saves and audits the rest", async () => {
    expect(unknownVariables("order_confirmed", "Hi {{firstName}} {{trackingNumber}} {{storeName}}")).toEqual([
      "trackingNumber",
    ]);
    await expect(
      saveTemplate(db, actor, "order_confirmed", { subject: "Hi", body: "{{quoteNumber}}", enabled: true }),
    ).rejects.toMatchObject({ fieldErrors: { body: expect.stringContaining("quoteNumber") } });
    await db.transaction((tx) =>
      saveTemplate(tx, actor, "order_confirmed", {
        subject: "Thank you, {{firstName}}",
        body: "Order {{orderNumber}} is paid.",
        enabled: false,
      }),
    );
    expect(await loadTemplate(db, "order_confirmed")).toMatchObject({
      subject: "Thank you, {{firstName}}",
      enabled: false,
      customised: true,
    });
    const [a] = await db.select().from(T.auditLog).where(eq(T.auditLog.entityId, "order_confirmed"));
    expect(a!.action).toBe("notification_template.update");
  });
});
