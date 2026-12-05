import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { type CheckoutInput, createOrderFromCart } from "@/server/orders/create";
import {
  cancelOrder,
  confirmEftPayment,
  expireOrder,
  markOrderPaid,
  setOrderStatus,
} from "@/server/orders/lifecycle";
import { sastDay } from "@/server/orders/numbering";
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

async function setupStore() {
  await updateSetting(db, actor, "store.eft_bank_details", {
    accountHolder: "BAC",
    bank: "FNB",
    accountNumber: "62000000000",
    branchCode: "250655",
    accountType: "Cheque",
  });
  await updateSetting(db, actor, "shipping.pickup", {
    enabled: true,
    address: "1 Studio Lane",
    hours: "Mon to Fri 9 to 5",
  });
}

async function cartWith(variantId: string, quantity: number) {
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId, quantity });
  return cartId;
}

async function checkout(cartId: string, over: Partial<CheckoutInput> = {}) {
  const cart = await loadCart(db, cartId);
  const courier = cart
    ? (await getDeliveryOptions(db, cart, address)).find((o) => o.method === "pudo_door")!
    : { quoteId: "00000000-0000-4000-8000-000000000000" };
  return db.transaction((tx) =>
    createOrderFromCart(tx, cartId, {
      email: "Thandi@Example.com",
      phone: "0821234567",
      firstName: "Thandi",
      lastName: "Mokoena",
      address,
      quoteId: courier.quoteId,
      paymentMethod: "eft",
      acceptTerms: true,
      ...over,
    }),
  );
}

const variant = async (id: string) => (await db.select().from(T.variants).where(eq(T.variants.id, id)))[0]!;

describe("checkout and order lifecycle", () => {
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
    await setupStore();
  });

  it("creates an EFT order, reserves stock and closes the cart", async () => {
    const tee = await makeTee(db, {}, 3);
    const v = tee.variants[0]!;
    const cartId = await cartWith(v.id, 2);
    const order = await checkout(cartId);

    expect(order.number).toMatch(new RegExp(`^ORD-${sastDay()}-0001$`));
    expect(order.totalCents).toBe(70_000 + 12_000);
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o).toMatchObject({
      status: "awaiting_eft",
      paymentStatus: "unpaid",
      email: "thandi@example.com",
      shippingCents: 12_000,
    });
    expect(o!.delivery).toMatchObject({ method: "pudo_door", serviceCode: "pudo-door-flat" });
    expect((await variant(v.id)).reserved).toBe(2);
    const [cart] = await db.select().from(T.carts).where(eq(T.carts.id, cartId));
    expect(cart).toMatchObject({ status: "converted", convertedOrderId: order.orderId });
    const jobs = await db.select().from(T.jobs);
    expect(jobs.map((j) => j.type).sort()).toEqual(["notify.email", "order.expire"]);
    const lines = await db.select().from(T.orderLines).where(eq(T.orderLines.orderId, order.orderId));
    expect(lines[0]).toMatchObject({
      productTitle: "Faith Over Fear Tee",
      quantity: 2,
      unitPriceCents: 35_000,
      lineTotalCents: 70_000,
    });
  });

  it("refuses a second checkout of the same cart", async () => {
    const tee = await makeTee(db, {}, 5);
    const cartId = await cartWith(tee.variants[0]!.id, 1);
    await checkout(cartId);
    await expect(checkout(cartId)).rejects.toThrow(/already been checked out/);
  });

  it("does not sell reserved stock twice", async () => {
    const tee = await makeTee(db, {}, 3);
    const v = tee.variants[0]!;
    const a = await cartWith(v.id, 2);
    const b = await cartWith(v.id, 1);
    await db.update(T.cartLines).set({ quantity: 2 }).where(eq(T.cartLines.cartId, b));
    await checkout(a);
    await expect(checkout(b)).rejects.toThrow(/changed|sold out/);
  });

  it("expiry releases the hold, gives the coupon back and is idempotent", async () => {
    const tee = await makeTee(db, {}, 3);
    const v = tee.variants[0]!;
    await db.insert(T.coupons).values({ code: "SAVE10", type: "percent", value: 10, usageLimit: 1 });
    const cartId = await cartWith(v.id, 1);
    await db.update(T.carts).set({ couponCode: "SAVE10" }).where(eq(T.carts.id, cartId));
    const order = await checkout(cartId);
    expect((await db.select().from(T.coupons))[0]!.timesUsed).toBe(1);

    expect(await db.transaction((tx) => expireOrder(tx, order.orderId))).toBe(false);
    const later = new Date(Date.now() + 100 * 3_600_000);
    expect(await db.transaction((tx) => expireOrder(tx, order.orderId, later))).toBe(true);
    expect(await db.transaction((tx) => expireOrder(tx, order.orderId, later))).toBe(false);
    expect((await variant(v.id)).reserved).toBe(0);
    expect((await db.select().from(T.coupons))[0]!.timesUsed).toBe(0);
    expect((await db.select().from(T.orders))[0]!.status).toBe("cancelled");
  });

  it("marks paid once, takes stock and queues emails", async () => {
    const tee = await makeTee(db, {}, 7);
    const v = tee.variants[0]!;
    const order = await checkout(await cartWith(v.id, 2));
    const r1 = await db.transaction((tx) =>
      confirmEftPayment(tx, actor, order.orderId, { amountCents: order.totalCents, reference: "FNB123" }),
    );
    const r2 = await db.transaction((tx) =>
      markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
    );
    expect([r1, r2]).toEqual(["paid", "already_paid"]);
    const after = await variant(v.id);
    expect(after).toMatchObject({ onHand: 5, reserved: 0 });
    const [o] = await db.select().from(T.orders);
    expect(o).toMatchObject({ status: "processing", paymentStatus: "paid" });
    const [c] = await db.select().from(T.customers);
    expect(c).toMatchObject({ orderCount: 1, totalSpentCents: order.totalCents });
    const pays = await db.select().from(T.payments);
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ status: "succeeded", providerRef: "FNB123" });
    const templates = (await db.select().from(T.jobs))
      .filter((j) => j.type === "notify.email")
      .map((j) => (j.payload as { template: string }).template);
    expect(templates.sort()).toEqual([
      "admin_low_stock",
      "admin_new_order",
      "order_confirmed",
      "order_received_eft",
    ]);
  });

  it("refuses a short payment", async () => {
    const tee = await makeTee(db, {}, 3);
    const order = await checkout(await cartWith(tee.variants[0]!.id, 1));
    await expect(
      db.transaction((tx) =>
        confirmEftPayment(tx, actor, order.orderId, { amountCents: 100, reference: "" }),
      ),
    ).rejects.toThrow(/less than/);
    expect((await db.select().from(T.orders))[0]!.paymentStatus).toBe("unpaid");
  });

  it("a payment after expiry still marks paid and takes stock, with a warning", async () => {
    const tee = await makeTee(db, {}, 1);
    const v = tee.variants[0]!;
    const order = await checkout(await cartWith(v.id, 1));
    await db.transaction((tx) =>
      cancelOrder(tx, order.orderId, { reason: "expired", expired: true, notify: false }),
    );
    expect(
      await db.transaction((tx) =>
        markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
      ),
    ).toBe("paid");
    expect(await variant(v.id)).toMatchObject({ onHand: 0, reserved: 0 });
    expect(
      (await db.select().from(T.systemEvents)).some((e) => e.message.includes("paid after it expired")),
    ).toBe(true);
  });

  it("pickup orders pay no delivery and move through collection", async () => {
    const tee = await makeTee(db, {}, 3);
    const cartId = await cartWith(tee.variants[0]!.id, 1);
    const cart = (await loadCart(db, cartId))!;
    const pickup = (await getDeliveryOptions(db, cart, null)).find((o) => o.method === "pickup")!;
    const order = await checkout(cartId, { quoteId: pickup.quoteId, address: null });
    expect(order.totalCents).toBe(35_000);
    await db.transaction((tx) =>
      markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
    );
    await db.transaction((tx) => setOrderStatus(tx, actor, order.orderId, "ready_for_pickup"));
    await db.transaction((tx) => setOrderStatus(tx, actor, order.orderId, "collected"));
    await expect(db.transaction((tx) => setOrderStatus(tx, actor, order.orderId, "shipped"))).rejects.toThrow(
      /cannot become/,
    );
  });

  it("free delivery over the threshold", async () => {
    await updateSetting(db, actor, "shipping.free_threshold", {
      enabled: true,
      thresholdCents: 60_000,
      methods: ["pudo_door"],
    });
    const tee = await makeTee(db, {}, 3);
    const order = await checkout(await cartWith(tee.variants[0]!.id, 2));
    expect(order.totalCents).toBe(70_000);
  });

  it("rejects a quote made for another address", async () => {
    const tee = await makeTee(db, {}, 3);
    const cartId = await cartWith(tee.variants[0]!.id, 1);
    const cart = (await loadCart(db, cartId))!;
    const q = (await getDeliveryOptions(db, cart, address)).find((o) => o.method === "pudo_door")!;
    await expect(
      checkout(cartId, { quoteId: q.quoteId, address: { ...address, line1: "99 Other Road" } }),
    ).rejects.toThrow(/address changed/);
  });
});
