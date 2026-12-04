import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { eraseCustomer, exportCustomerData } from "@/server/customers/privacy";
import {
  deleteAddress,
  linkCustomerToUser,
  listAddresses,
  MAX_ADDRESSES,
  mergeCartOnSignIn,
  rememberAddress,
  reorder,
  saveAddress,
  toggleWishlist,
  updateProfile,
} from "@/server/customers/service";
import { type CheckoutInput, createOrderFromCart } from "@/server/orders/create";
import { cancelOrder, confirmEftPayment, setOrderStatus } from "@/server/orders/lifecycle";
import { updateSetting } from "@/server/settings/service";
import { getDeliveryOptions } from "@/server/shipping/options";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;
const USER = "22222222-2222-4222-8222-222222222222";

const address = {
  firstName: "Thandi",
  lastName: "Mokoena",
  phone: "0821234567",
  line1: "12 Church Street",
  city: "Pretoria",
  province: "Gauteng" as const,
  postalCode: "0002",
};

async function cartWith(variantId: string, quantity: number, customerId: string | null = null) {
  const cartId = await ensureCart(db, null, customerId);
  await addToCart(db, cartId, { variantId, quantity });
  return cartId;
}

async function checkout(
  cartId: string,
  over: Partial<CheckoutInput> = {},
  ctx: { userId?: string; customerId?: string } = {},
) {
  const cart = await loadCart(db, cartId);
  const courier = (await getDeliveryOptions(db, cart!, address)).find((o) => o.method === "courier_guy")!;
  return db.transaction((tx) =>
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
        ...over,
      },
      { ip: "198.51.100.7", ...ctx },
    ),
  );
}

const customerByEmail = async (email: string) =>
  (await db.select().from(T.customers).where(eq(T.customers.email, email)))[0];

describe("customer accounts", () => {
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

  it("brings guest orders into the account on first sign-in, once", async () => {
    const tee = await makeTee(db);
    const order = await checkout(await cartWith(tee.variants[0]!.id, 1));
    const guest = await customerByEmail("thandi@example.com");
    expect(guest?.userId).toBeNull();

    const id = await linkCustomerToUser(db, { id: USER, email: "Thandi@Example.com" });
    expect(id).toBe(guest!.id);
    expect(await linkCustomerToUser(db, { id: USER, email: "thandi@example.com" })).toBe(id);
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o!.customerId).toBe(id);
    expect((await customerByEmail("thandi@example.com"))!.userId).toBe(USER);

    const fresh = await linkCustomerToUser(db, {
      id: "33333333-3333-4333-8333-333333333333",
      email: "new@example.com",
      firstName: "Naledi",
    });
    expect(await customerByEmail("new@example.com")).toMatchObject({ id: fresh, firstName: "Naledi" });
  });

  it("records consent at checkout and keeps an account holder's details from guests", async () => {
    const tee = await makeTee(db);
    const id = await linkCustomerToUser(db, { id: USER, email: "thandi@example.com", firstName: "Thandi" });
    await checkout(
      await cartWith(tee.variants[0]!.id, 1),
      { whatsappOptIn: true },
      { userId: USER, customerId: id },
    );
    // Someone else checks out as a guest with the same email and a different name.
    await checkout(await cartWith(tee.variants[0]!.id, 1), { firstName: "Mallory", phone: "0839999999" });
    const c = await customerByEmail("thandi@example.com");
    expect(c).toMatchObject({ firstName: "Thandi", phone: "0821234567", whatsappOptIn: true });
    const consents = await db.select().from(T.consents).where(eq(T.consents.customerId, id));
    expect(consents.map((x) => `${x.kind}:${x.granted}:${x.source}`).sort()).toEqual([
      "terms:true:checkout",
      "whatsapp:true:checkout",
    ]);
    expect(consents[0]!.ip).toBe("198.51.100.7");

    await updateProfile(
      db,
      id,
      { firstName: "Thandi", phone: "0821234567", whatsappOptIn: false },
      "account",
    );
    const after = await db.select().from(T.consents).where(eq(T.consents.customerId, id));
    expect(after.filter((x) => x.kind === "whatsapp").map((x) => x.granted)).toEqual([true, false]);
    await expect(
      updateProfile(db, id, { firstName: "Thandi", phone: "", whatsappOptIn: true }, "account"),
    ).rejects.toThrow(/mobile number/);
  });

  it("merges the bag from another visit into this browser's bag", async () => {
    const tee = await makeTee(db);
    const [s, m] = tee.variants;
    const id = await linkCustomerToUser(db, { id: USER, email: "thandi@example.com" });
    const older = await cartWith(s!.id, 1, id);
    await addToCart(db, older, { variantId: m!.id, quantity: 2 });
    const browser = await cartWith(s!.id, 2);

    expect(await mergeCartOnSignIn(db, id, browser)).toBe(browser);
    const cart = await loadCart(db, browser);
    const qty = Object.fromEntries(cart!.lines.map((l) => [l.variantId, l.quantity]));
    expect(qty).toEqual({ [s!.id]: 3, [m!.id]: 2 });
    const [o] = await db.select().from(T.carts).where(eq(T.carts.id, older));
    expect(o!.status).toBe("merged");
    const [b] = await db.select().from(T.carts).where(eq(T.carts.id, browser));
    expect(b!.customerId).toBe(id);

    // A new browser with no bag picks up the account's bag.
    expect(await mergeCartOnSignIn(db, id, null)).toBe(browser);
  });

  it("keeps an address book with one default", async () => {
    const id = await linkCustomerToUser(db, { id: USER, email: "thandi@example.com" });
    const first = await saveAddress(db, id, null, address, false);
    const second = await saveAddress(db, id, null, { ...address, line1: "4 Grace Avenue" }, true);
    let list = await listAddresses(db, id);
    expect(list.map((a) => [a.id, a.isDefault])).toEqual([
      [second, true],
      [first, false],
    ]);
    await expect(saveAddress(db, id, null, { ...address, postalCode: "12" }, false)).rejects.toThrow(
      /highlighted/,
    );
    await deleteAddress(db, id, second);
    list = await listAddresses(db, id);
    expect(list).toHaveLength(1);
    expect(list[0]!.isDefault).toBe(true);

    await rememberAddress(db, id, { ...address });
    expect(await listAddresses(db, id)).toHaveLength(1);
    for (let i = 0; i < MAX_ADDRESSES + 2; i++)
      await rememberAddress(db, id, { ...address, line1: `${i} Main Road` });
    expect(await listAddresses(db, id)).toHaveLength(MAX_ADDRESSES);
    await expect(saveAddress(db, id, null, { ...address, line1: "99 Last Street" }, false)).rejects.toThrow(
      /up to/,
    );
    const other = await linkCustomerToUser(db, {
      id: "44444444-4444-4444-8444-444444444444",
      email: "o@x.co",
    });
    await expect(deleteAddress(db, other, list[0]!.id)).rejects.toThrow(/not found/);
  });

  it("saves and unsaves products", async () => {
    const tee = await makeTee(db);
    const id = await linkCustomerToUser(db, { id: USER, email: "thandi@example.com" });
    expect(await toggleWishlist(db, id, tee.id)).toBe(true);
    expect(await toggleWishlist(db, id, tee.id)).toBe(false);
    await db.update(T.products).set({ status: "archived" }).where(eq(T.products.id, tee.id));
    await expect(toggleWishlist(db, id, tee.id)).rejects.toThrow(/no longer available/);
  });

  it("reorders what is still available and names what is not", async () => {
    const tee = await makeTee(db);
    const other = await makeTee(db, { title: "Grace Tee", slug: "grace-tee" });
    const id = await linkCustomerToUser(db, { id: USER, email: "thandi@example.com" });
    const cartId = await cartWith(tee.variants[0]!.id, 2, id);
    await addToCart(db, cartId, { variantId: other.variants[1]!.id, quantity: 1 });
    const order = await checkout(cartId, {}, { userId: USER, customerId: id });
    await db.update(T.products).set({ status: "archived" }).where(eq(T.products.id, other.id));

    const r = await db.transaction((tx) => reorder(tx, id, order.orderId, null));
    expect(r.added).toBe(1);
    expect(r.skipped).toEqual(["Grace Tee, M"]);
    const cart = await loadCart(db, r.cartId);
    expect(cart!.lines.map((l) => [l.variantId, l.quantity])).toEqual([[tee.variants[0]!.id, 2]]);
    const stranger = await linkCustomerToUser(db, {
      id: "55555555-5555-4555-8555-555555555555",
      email: "x@y.co",
    });
    await expect(reorder(db, stranger, order.orderId, null)).rejects.toThrow(/not found/);
  });

  it("exports everything and erases personal details once orders are finished", async () => {
    const tee = await makeTee(db);
    const id = await linkCustomerToUser(db, { id: USER, email: "thandi@example.com" });
    const order = await checkout(
      await cartWith(tee.variants[0]!.id, 1),
      {},
      { userId: USER, customerId: id },
    );
    await saveAddress(db, id, null, address, true);
    await toggleWishlist(db, id, tee.id);

    const data = await exportCustomerData(db, id);
    expect(data.customer.email).toBe("thandi@example.com");
    expect(data.orders[0]).toMatchObject({ number: order.number, items: [{ quantity: 1 }] });
    expect(data.addresses).toHaveLength(1);
    expect(data.wishlist).toHaveLength(1);
    expect(data.consents.length).toBeGreaterThan(0);
    expect("internalNotes" in data.customer).toBe(false);

    await expect(eraseCustomer(db, actor, id, "customer")).rejects.toThrow(/still in progress/);
    await confirmEftPayment(db, actor, order.orderId, { amountCents: order.totalCents, reference: "x" });
    await setOrderStatus(db, actor, order.orderId, "shipped");
    await setOrderStatus(db, actor, order.orderId, "delivered");

    await db.transaction((tx) => eraseCustomer(tx, actor, id, "admin"));
    const [c] = await db.select().from(T.customers).where(eq(T.customers.id, id));
    expect(c).toMatchObject({ firstName: "", phone: "", userId: null, whatsappOptIn: false });
    expect(c!.email).toMatch(/^erased-.*@erased\.invalid$/);
    expect(c!.erasedAt).not.toBeNull();
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o).toMatchObject({ firstName: "Erased", phone: "", shippingAddress: null, ip: null });
    expect(o!.totalCents).toBe(order.totalCents);
    expect(await listAddresses(db, id)).toHaveLength(0);
    const audits = await db.select().from(T.auditLog).where(eq(T.auditLog.action, "customer.erase"));
    expect(audits).toHaveLength(1);
    // No auth schema in the test database: the operator is told to delete the sign-in by hand.
    const events = await db.select().from(T.systemEvents).where(eq(T.systemEvents.source, "privacy"));
    expect(events).toHaveLength(1);
    await expect(eraseCustomer(db, actor, id, "admin")).rejects.toThrow(/already erased/);

    // The email is free again: a new order creates a new customer.
    await checkout(await cartWith(tee.variants[0]!.id, 1));
    const again = await customerByEmail("thandi@example.com");
    expect(again!.id).not.toBe(id);
  });

  it("erasure is allowed after an order is cancelled", async () => {
    const tee = await makeTee(db);
    const order = await checkout(await cartWith(tee.variants[0]!.id, 1));
    const guest = await customerByEmail("thandi@example.com");
    await cancelOrder(db, order.orderId, { reason: "Customer asked", actor });
    await db.transaction((tx) => eraseCustomer(tx, actor, guest!.id, "admin"));
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o!.email).toMatch(/@erased\.invalid$/);
  });
});
