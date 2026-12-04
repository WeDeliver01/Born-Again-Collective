import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import type { Address } from "@/db/schema/commerce";
import { type Actor, audit } from "@/server/audit";
import { addToCart, ensureCart } from "@/server/cart/service";
import { isUserError, UserError } from "@/server/errors";
import { addressSchema } from "@/server/orders/create";
import { recordConsent } from "./consents";

const T = schema;

export const MAX_ADDRESSES = 10;

/**
 * The customer record for a signed-in user. Matches the user first, then a guest record with the
 * same (verified) email, so orders placed as a guest appear in the new account. Creates one if
 * neither exists.
 */
export async function linkCustomerToUser(
  db: DbOrTx,
  user: { id: string; email: string; firstName?: string; lastName?: string },
): Promise<string> {
  const email = user.email.trim().toLowerCase();
  const [mine] = await db
    .select({ id: T.customers.id, email: T.customers.email })
    .from(T.customers)
    .where(eq(T.customers.userId, user.id));
  if (mine) return mine.id;

  const [byEmail] = await db
    .select({ id: T.customers.id, userId: T.customers.userId, firstName: T.customers.firstName })
    .from(T.customers)
    .where(eq(T.customers.email, email))
    .for("update");
  if (byEmail) {
    // The email is verified by the sign-in, so the record is theirs. A record held by another user
    // means the email moved accounts in Supabase: the newest proof of the email wins.
    await db
      .update(T.customers)
      .set({
        userId: user.id,
        erasedAt: null,
        updatedAt: new Date(),
        ...(byEmail.firstName ? {} : { firstName: user.firstName ?? "", lastName: user.lastName ?? "" }),
      })
      .where(eq(T.customers.id, byEmail.id));
    return byEmail.id;
  }

  const [row] = await db
    .insert(T.customers)
    .values({ userId: user.id, email, firstName: user.firstName ?? "", lastName: user.lastName ?? "" })
    .onConflictDoUpdate({ target: T.customers.email, set: { userId: user.id, updatedAt: new Date() } })
    .returning({ id: T.customers.id });
  return row!.id;
}

/**
 * After sign-in: one bag. Items in the bag from this browser are kept, and anything left in the
 * customer's bag from another visit is moved into it. Returns the cart id the cookie should hold.
 */
export async function mergeCartOnSignIn(
  db: DbOrTx,
  customerId: string,
  cookieCartId: string | null,
): Promise<string | null> {
  const [current] = cookieCartId
    ? await db
        .select({ id: T.carts.id, customerId: T.carts.customerId })
        .from(T.carts)
        .where(and(eq(T.carts.id, cookieCartId), eq(T.carts.status, "active")))
    : [];
  const older = await db
    .select({ id: T.carts.id })
    .from(T.carts)
    .where(and(eq(T.carts.customerId, customerId), eq(T.carts.status, "active")))
    .orderBy(desc(T.carts.lastActivityAt));
  const others = older.filter((c) => c.id !== current?.id);

  if (!current) {
    // No bag in this browser: pick up the customer's latest one, if any.
    const [latest, ...rest] = others;
    for (const c of rest) await moveLines(db, c.id, latest!.id);
    return latest?.id ?? null;
  }
  if (current.customerId !== customerId) {
    await db
      .update(T.carts)
      .set({ customerId, lastActivityAt: new Date() })
      .where(eq(T.carts.id, current.id));
  }
  for (const c of others) await moveLines(db, c.id, current.id);
  return current.id;
}

/** Move every line from one cart into another, adding quantities where the same item is in both. */
async function moveLines(db: DbOrTx, fromId: string, toId: string) {
  const [from, to] = await Promise.all([
    db.select().from(T.cartLines).where(eq(T.cartLines.cartId, fromId)).orderBy(asc(T.cartLines.createdAt)),
    db.select().from(T.cartLines).where(eq(T.cartLines.cartId, toId)),
  ]);
  const key = (l: { variantId: string; personalisation: unknown }) =>
    `${l.variantId}|${JSON.stringify(l.personalisation ?? {})}`;
  const children = (lines: typeof from, parentId: string) => lines.filter((l) => l.parentLineId === parentId);
  for (const line of from.filter((l) => !l.parentLineId)) {
    const kids = children(from, line.id);
    // A gift box with add-ons is never combined: its contents are its own.
    const same = kids.length
      ? undefined
      : to.find((t) => !t.parentLineId && !children(to, t.id).length && key(t) === key(line));
    if (same) {
      await db
        .update(T.cartLines)
        .set({ quantity: same.quantity + line.quantity })
        .where(eq(T.cartLines.id, same.id));
      await db.delete(T.cartLines).where(eq(T.cartLines.id, line.id));
    } else {
      await db.update(T.cartLines).set({ cartId: toId }).where(eq(T.cartLines.id, line.id));
      for (const k of kids)
        await db.update(T.cartLines).set({ cartId: toId }).where(eq(T.cartLines.id, k.id));
    }
  }
  await db.update(T.carts).set({ status: "merged" }).where(eq(T.carts.id, fromId));
}

// Profile

export const profileSchema = z.object({
  firstName: z.string().trim().min(1, "Required").max(60),
  lastName: z.string().trim().max(60).default(""),
  phone: z
    .string()
    .trim()
    .regex(/^(\+?[\d\s()-]{9,20})?$/, "Enter a valid phone number")
    .default(""),
  whatsappOptIn: z.boolean().default(false),
});

/** The customer's own details. Changing WhatsApp consent is recorded. */
export async function updateProfile(
  db: DbOrTx,
  customerId: string,
  raw: z.input<typeof profileSchema>,
  source: "account" | "admin",
  ip?: string | null,
) {
  const parsed = profileSchema.safeParse(raw);
  if (!parsed.success)
    throw new UserError(
      "Please check the highlighted fields.",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const input = parsed.data;
  const [before] = await db.select().from(T.customers).where(eq(T.customers.id, customerId)).for("update");
  if (!before || before.erasedAt) throw new UserError("This customer no longer exists.");
  if (input.whatsappOptIn && !input.phone)
    throw new UserError("Add a mobile number to get WhatsApp updates.", { phone: "Required for WhatsApp" });
  const now = new Date();
  await db
    .update(T.customers)
    .set({
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      whatsappOptIn: input.whatsappOptIn,
      whatsappOptInAt: input.whatsappOptIn ? (before.whatsappOptIn ? before.whatsappOptInAt : now) : null,
      updatedAt: now,
    })
    .where(eq(T.customers.id, customerId));
  if (input.whatsappOptIn !== before.whatsappOptIn)
    await recordConsent(db, customerId, "whatsapp", input.whatsappOptIn, source, ip);
  return before;
}

// Addresses

export async function listAddresses(db: DbOrTx, customerId: string) {
  return db
    .select()
    .from(T.addresses)
    .where(eq(T.addresses.customerId, customerId))
    .orderBy(desc(T.addresses.isDefault), desc(T.addresses.createdAt));
}

function parseAddress(raw: unknown): Address {
  const parsed = addressSchema.safeParse(raw);
  if (!parsed.success)
    throw new UserError(
      "Please check the highlighted fields.",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const a = parsed.data;
  return {
    ...a,
    company: a.company || undefined,
    line2: a.line2 || undefined,
    suburb: a.suburb || undefined,
  };
}

const sameAddress = (a: Address, b: Address) =>
  [a.line1, a.line2 ?? "", a.city, a.postalCode, a.firstName, a.lastName].join("|").toLowerCase() ===
  [b.line1, b.line2 ?? "", b.city, b.postalCode, b.firstName, b.lastName].join("|").toLowerCase();

async function clearDefault(db: DbOrTx, customerId: string) {
  await db.update(T.addresses).set({ isDefault: false }).where(eq(T.addresses.customerId, customerId));
}

/** Add or change a saved address. The first one saved becomes the default. */
export async function saveAddress(
  db: DbOrTx,
  customerId: string,
  addressId: string | null,
  raw: unknown,
  makeDefault: boolean,
): Promise<string> {
  const address = parseAddress(raw);
  const existing = await listAddresses(db, customerId);
  if (addressId) {
    if (!existing.some((a) => a.id === addressId)) throw new UserError("That address was not found.");
    if (makeDefault) await clearDefault(db, customerId);
    await db
      .update(T.addresses)
      .set({ address, ...(makeDefault ? { isDefault: true } : {}) })
      .where(eq(T.addresses.id, addressId));
    return addressId;
  }
  if (existing.length >= MAX_ADDRESSES)
    throw new UserError(`You can save up to ${MAX_ADDRESSES} addresses. Remove one first.`);
  const isDefault = makeDefault || existing.length === 0;
  if (isDefault) await clearDefault(db, customerId);
  const [row] = await db
    .insert(T.addresses)
    .values({ customerId, address, isDefault })
    .returning({ id: T.addresses.id });
  return row!.id;
}

export async function deleteAddress(db: DbOrTx, customerId: string, addressId: string) {
  const [gone] = await db
    .delete(T.addresses)
    .where(and(eq(T.addresses.id, addressId), eq(T.addresses.customerId, customerId)))
    .returning({ isDefault: T.addresses.isDefault });
  if (!gone) throw new UserError("That address was not found.");
  if (gone.isDefault) {
    const [next] = await listAddresses(db, customerId);
    if (next) await db.update(T.addresses).set({ isDefault: true }).where(eq(T.addresses.id, next.id));
  }
}

/** Keep the address used at checkout, unless it is already saved or the book is full. */
export async function rememberAddress(db: DbOrTx, customerId: string, address: Address) {
  const existing = await listAddresses(db, customerId);
  if (existing.some((a) => sameAddress(a.address, address)) || existing.length >= MAX_ADDRESSES) return;
  await db.insert(T.addresses).values({ customerId, address, isDefault: existing.length === 0 });
}

// Wishlist

export async function toggleWishlist(db: DbOrTx, customerId: string, productId: string): Promise<boolean> {
  const removed = await db
    .delete(T.wishlistItems)
    .where(and(eq(T.wishlistItems.customerId, customerId), eq(T.wishlistItems.productId, productId)))
    .returning({ productId: T.wishlistItems.productId });
  if (removed.length) return false;
  const [p] = await db
    .select({ id: T.products.id })
    .from(T.products)
    .where(and(eq(T.products.id, productId), eq(T.products.status, "active")));
  if (!p) throw new UserError("This item is no longer available.");
  await db.insert(T.wishlistItems).values({ customerId, productId }).onConflictDoNothing();
  return true;
}

export async function isInWishlist(db: DbOrTx, customerId: string, productId: string) {
  const [row] = await db
    .select({ id: T.wishlistItems.productId })
    .from(T.wishlistItems)
    .where(and(eq(T.wishlistItems.customerId, customerId), eq(T.wishlistItems.productId, productId)));
  return Boolean(row);
}

// Orders

/** A customer's orders, newest first. Guest orders with the same email were linked at sign-in. */
export async function customerOrders(db: DbOrTx, customerId: string, limit = 100) {
  return db
    .select()
    .from(T.orders)
    .where(eq(T.orders.customerId, customerId))
    .orderBy(desc(T.orders.createdAt))
    .limit(limit);
}

export interface ReorderResult {
  added: number;
  skipped: string[];
}

/**
 * Put the items from a past order back in the bag at today's prices. Anything sold out, no longer
 * sold, or with a quote that has been retired is skipped and named, so the customer knows.
 */
export async function reorder(
  db: DbOrTx,
  customerId: string,
  orderId: string,
  cartId: string | null,
): Promise<ReorderResult & { cartId: string }> {
  const [o] = await db
    .select({ id: T.orders.id })
    .from(T.orders)
    .where(and(eq(T.orders.id, orderId), eq(T.orders.customerId, customerId)));
  if (!o) throw new UserError("That order was not found.");
  const lines = await db
    .select()
    .from(T.orderLines)
    .where(eq(T.orderLines.orderId, orderId))
    .orderBy(asc(T.orderLines.position));
  const id = await ensureCart(db, cartId, customerId);
  await db
    .update(T.carts)
    .set({ customerId, lastActivityAt: new Date() })
    .where(and(eq(T.carts.id, id), isNull(T.carts.customerId)));
  const result: ReorderResult = { added: 0, skipped: [] };
  for (const line of lines.filter((l) => !l.parentLineId)) {
    const label = line.variantTitle ? `${line.productTitle}, ${line.variantTitle}` : line.productTitle;
    if (!line.variantId) {
      result.skipped.push(label);
      continue;
    }
    const kids = lines.filter((k) => k.parentLineId === line.id && k.variantId);
    const p = line.personalisation;
    try {
      // A savepoint per line: one item that cannot be added does not undo the others.
      await db.transaction(async (sp) => {
        await addToCart(sp, id, {
          variantId: line.variantId!,
          quantity: line.quantity,
          baptism: p.baptism ? { quoteId: p.baptism.quoteId, date: p.baptism.date } : undefined,
          giftMessage: p.giftMessage,
          addons: kids.map((k) => ({
            variantId: k.variantId!,
            quantity: Math.max(1, Math.round(k.quantity / Math.max(line.quantity, 1))),
          })),
        });
      });
      result.added += 1;
    } catch (err) {
      if (!isUserError(err)) throw err;
      result.skipped.push(label);
    }
  }
  return { ...result, cartId: id };
}

/** Admin note on a customer, audited. */
export async function setCustomerNotes(db: DbOrTx, actor: Actor, customerId: string, notes: string) {
  const text = notes.trim().slice(0, 4_000);
  const [before] = await db
    .select({ notes: T.customers.notes })
    .from(T.customers)
    .where(eq(T.customers.id, customerId));
  if (!before) throw new UserError("That customer was not found.");
  await db
    .update(T.customers)
    .set({ notes: text, updatedAt: new Date() })
    .where(eq(T.customers.id, customerId));
  await audit(db, actor, {
    action: "customer.notes",
    entityType: "customer",
    entityId: customerId,
    before: { notes: before.notes },
    after: { notes: text },
  });
}

/** Admin edit of a customer's contact details, audited. */
export async function adminUpdateCustomer(
  db: DbOrTx,
  actor: Actor,
  customerId: string,
  raw: z.input<typeof profileSchema>,
) {
  const before = await updateProfile(db, customerId, raw, "admin", actor.ip);
  await audit(db, actor, {
    action: "customer.update",
    entityType: "customer",
    entityId: customerId,
    before: {
      firstName: before.firstName,
      lastName: before.lastName,
      phone: before.phone,
      whatsappOptIn: before.whatsappOptIn,
    },
    after: raw,
  });
}

export const customerCountSql = sql<number>`count(*)::int`;
