import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { type Address, PAYMENT_METHODS, type PaymentMethod } from "@/db/schema/commerce";
import { computeTotals } from "@/server/cart/pricing";
import { CartError, loadCart } from "@/server/cart/service";
import { recordConsent } from "@/server/customers/consents";
import { enqueue } from "@/server/jobs/queue";
import { availablePaymentMethods } from "@/server/payments/methods";
import { PROVINCES } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { claimQuote } from "@/server/shipping/options";
import { addOrderEvent } from "./events";
import { nextNumber } from "./numbering";

const T = schema;

export const addressSchema = z.object({
  firstName: z.string().trim().min(1, "Required").max(60),
  lastName: z.string().trim().min(1, "Required").max(60),
  company: z.string().trim().max(80).optional(),
  phone: z.string().trim().min(9, "Enter a phone number").max(20),
  line1: z.string().trim().min(3, "Required").max(120),
  line2: z.string().trim().max(120).optional(),
  suburb: z.string().trim().max(80).optional(),
  city: z.string().trim().min(2, "Required").max(80),
  province: z.enum(PROVINCES, "Choose a province"),
  postalCode: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Four digits"),
});

export const checkoutSchema = z.object({
  email: z.email("Enter a valid email").transform((e) => e.toLowerCase()),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s()-]{9,20}$/, "Enter a valid phone number"),
  firstName: z.string().trim().min(1, "Required").max(60),
  lastName: z.string().trim().min(1, "Required").max(60),
  address: addressSchema.nullable(),
  quoteId: z.uuid("Choose a delivery option"),
  locker: z
    .object({ id: z.string().min(1).max(60), name: z.string().max(120), address: z.string().max(240) })
    .optional(),
  paymentMethod: z.enum(PAYMENT_METHODS, "Choose how to pay"),
  note: z.string().trim().max(500).default(""),
  whatsappOptIn: z.boolean().default(false),
  acceptTerms: z.literal(true, "Please accept the terms"),
});
export type CheckoutInput = z.input<typeof checkoutSchema>;

export interface CreatedOrder {
  orderId: string;
  number: string;
  accessToken: string;
  totalCents: number;
  paymentMethod: PaymentMethod;
}

function fieldErrors(err: z.ZodError) {
  return Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message]));
}

/**
 * Find or create the customer record for an order, keep the latest contact details and record the
 * consents given at checkout. A guest checkout using the email of someone with an account does not
 * change that account's details: only the account holder can.
 */
export async function upsertCustomer(
  db: DbOrTx,
  c: {
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    whatsappOptIn: boolean;
    userId?: string | null;
    customerId?: string | null;
    ip?: string | null;
  },
): Promise<string> {
  const now = new Date();
  const optIn = c.whatsappOptIn ? { whatsappOptIn: true, whatsappOptInAt: now } : {};
  const details = { firstName: c.firstName, lastName: c.lastName, phone: c.phone };
  let id: string;
  let consentApplies = true;
  let wasOptedIn = false;

  if (c.customerId) {
    const [row] = await db
      .select({ whatsappOptIn: T.customers.whatsappOptIn })
      .from(T.customers)
      .where(eq(T.customers.id, c.customerId))
      .for("update");
    if (!row) throw new CartError("Please sign in again.");
    wasOptedIn = row.whatsappOptIn;
    await db
      .update(T.customers)
      .set({ ...details, ...optIn, acceptedTermsAt: now, updatedAt: now })
      .where(eq(T.customers.id, c.customerId));
    id = c.customerId;
  } else {
    const [inserted] = await db
      .insert(T.customers)
      .values({ email: c.email, ...details, ...optIn, acceptedTermsAt: now, userId: c.userId ?? null })
      .onConflictDoNothing({ target: T.customers.email })
      .returning({ id: T.customers.id });
    if (inserted) id = inserted.id;
    else {
      const [existing] = await db
        .select({ id: T.customers.id, userId: T.customers.userId, whatsappOptIn: T.customers.whatsappOptIn })
        .from(T.customers)
        .where(eq(T.customers.email, c.email))
        .for("update");
      id = existing!.id;
      wasOptedIn = existing!.whatsappOptIn;
      const someoneElsesAccount = Boolean(existing!.userId && existing!.userId !== c.userId);
      consentApplies = !someoneElsesAccount;
      await db
        .update(T.customers)
        .set({
          acceptedTermsAt: now,
          updatedAt: now,
          erasedAt: null,
          // Opting in is recorded; leaving the box unticked on a later order does not opt out.
          ...(someoneElsesAccount ? {} : { ...details, ...optIn }),
        })
        .where(eq(T.customers.id, id));
    }
  }
  if (consentApplies) {
    await recordConsent(db, id, "terms", true, "checkout", c.ip);
    if (c.whatsappOptIn && !wasOptedIn) await recordConsent(db, id, "whatsapp", true, "checkout", c.ip);
  }
  return id;
}

/**
 * Turn a cart into an order in one transaction: prices recalculated, delivery quote checked, stock
 * reserved under row locks, coupon use counted, cart closed, and the follow-up jobs queued. Pass a
 * transaction; if anything fails nothing is kept.
 */
export async function createOrderFromCart(
  tx: DbOrTx,
  cartId: string,
  raw: CheckoutInput,
  ctx: {
    ip?: string | null;
    userId?: string | null;
    customerId?: string | null;
    sessionId?: string;
    now?: Date;
  } = {},
): Promise<CreatedOrder> {
  const parsed = checkoutSchema.safeParse(raw);
  if (!parsed.success) throw new CartError("Please check the highlighted fields.", fieldErrors(parsed.error));
  const input = parsed.data;
  const now = ctx.now ?? new Date();

  // One checkout per cart at a time: a double click waits here and then finds the cart converted.
  const [locked] = await tx.execute<{ status: string }>(
    sql`SELECT status FROM carts WHERE id = ${cartId} FOR UPDATE`,
  );
  if (locked?.status !== "active")
    throw new CartError("This bag has already been checked out. Check your email for the order.");

  const methods = await availablePaymentMethods(tx);
  if (!methods.includes(input.paymentMethod))
    throw new CartError("That payment method is not available. Please choose another.");

  const cart = await loadCart(tx, cartId, { email: input.email, now });
  if (!cart || cart.lines.length === 0) throw new CartError("Your bag is empty.");
  if (cart.hasProblems) throw new CartError("Some items in your bag changed. Please review your bag.");
  if (cart.coupon && !cart.coupon.ok)
    throw new CartError(`Discount code: ${cart.coupon.message} Remove it to continue.`);
  const net = cart.totals.subtotalCents - cart.totals.discountCents;
  if (cart.minimumOrderCents > 0 && net < cart.minimumOrderCents) {
    throw new CartError(`The minimum order is R${(cart.minimumOrderCents / 100).toFixed(2)}.`);
  }

  const delivery = await claimQuote(tx, input.quoteId, cartId, input.address, input.locker);
  if (delivery.method !== "pickup" && !input.address)
    throw new CartError("Enter a delivery address.", { "address.line1": "Required" });
  const vat = await getSetting(tx, "tax.vat");
  const totals = computeTotals({
    subtotalCents: cart.totals.subtotalCents,
    discountCents: cart.totals.discountCents,
    shippingCents: delivery.amountCents,
    vat,
  });
  if (totals.totalCents <= 0) throw new CartError("This order has nothing to pay. Please contact us.");

  // Reserve stock. Locks are taken in id order so two checkouts cannot deadlock.
  const units = new Map<string, number>();
  for (const l of cart.lines) units.set(l.variantId, (units.get(l.variantId) ?? 0) + l.units);
  const variantIds = [...units.keys()].sort();
  const vs = await tx.execute<{ id: string; on_hand: number; reserved: number; stock_mode: string }>(
    sql`SELECT id, on_hand, reserved, stock_mode FROM variants WHERE id IN (${sql.join(
      variantIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}) ORDER BY id FOR UPDATE`,
  );
  for (const v of vs) {
    const want = units.get(v.id)!;
    if (v.stock_mode === "tracked" && v.on_hand - v.reserved < want) {
      const line = cart.lines.find((l) => l.variantId === v.id)!;
      throw new CartError(
        `${line.productTitle}${line.variantTitle ? ` (${line.variantTitle})` : ""} just sold out. Please review your bag.`,
      );
    }
  }

  const window = await getSetting(tx, "orders.payment_window");
  const isEft = input.paymentMethod === "eft";
  const expiresAt = new Date(
    now.getTime() + (isEft ? window.eftHours * 3_600_000 : window.cardMinutes * 60_000),
  );
  const number = await nextNumber(tx, "order", now);
  const accessToken = randomBytes(24).toString("base64url");
  const customerId = await upsertCustomer(tx, {
    email: input.email,
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone,
    whatsappOptIn: input.whatsappOptIn,
    userId: ctx.userId,
    customerId: ctx.customerId,
    ip: ctx.ip,
  });

  const [order] = await tx
    .insert(T.orders)
    .values({
      number,
      accessToken,
      customerId,
      email: input.email,
      phone: input.phone,
      firstName: input.firstName,
      lastName: input.lastName,
      status: isEft ? "awaiting_eft" : "pending_payment",
      paymentMethod: input.paymentMethod,
      delivery,
      shippingAddress: delivery.method === "pickup" ? null : (input.address as Address),
      ...totals,
      couponCode: cart.coupon?.ok ? cart.coupon.code : null,
      customerNote: input.note,
      cartId,
      expiresAt,
      ip: ctx.ip ?? null,
      createdAt: now,
    })
    .returning({ id: T.orders.id });
  const orderId = order!.id;

  // Lines, parents first so add-ons can point at their box.
  const idMap = new Map<string, string>();
  const ordered = [...cart.lines.filter((l) => !l.parentId), ...cart.lines.filter((l) => l.parentId)];
  for (const [i, l] of ordered.entries()) {
    const [row] = await tx
      .insert(T.orderLines)
      .values({
        orderId,
        parentLineId: l.parentId ? (idMap.get(l.parentId) ?? null) : null,
        productId: l.productId,
        variantId: l.variantId,
        kind: l.kind,
        productTitle: l.productTitle,
        variantTitle: l.variantTitle,
        sku: l.sku,
        quantity: l.units,
        listUnitPriceCents: l.listUnitPriceCents,
        unitPriceCents: l.unitPriceCents,
        lineTotalCents: l.lineTotalCents,
        personalisation: l.personalisation,
        returnable: l.returnable,
        weightGrams: l.weightGrams,
        imageMediaId: l.image?.id ?? null,
        leadTimeDays: l.leadTimeDays,
        position: i,
      })
      .returning({ id: T.orderLines.id });
    idMap.set(l.id, row!.id);
  }

  for (const v of vs) {
    if (v.stock_mode !== "tracked") continue;
    const q = units.get(v.id)!;
    await tx
      .update(T.variants)
      .set({ reserved: sql`${T.variants.reserved} + ${q}` })
      .where(eq(T.variants.id, v.id));
    await tx.insert(T.stockReservations).values({ orderId, variantId: v.id, quantity: q });
  }

  if (cart.coupon?.ok) {
    const [c] = await tx.select().from(T.coupons).where(eq(T.coupons.code, cart.coupon.code));
    const counted = await tx
      .update(T.coupons)
      .set({ timesUsed: sql`${T.coupons.timesUsed} + 1` })
      .where(
        and(
          eq(T.coupons.id, c!.id),
          sql`(${T.coupons.usageLimit} IS NULL OR ${T.coupons.timesUsed} < ${T.coupons.usageLimit})`,
        ),
      )
      .returning({ id: T.coupons.id });
    if (!counted.length)
      throw new CartError("That discount code has just been used up. Remove it to continue.");
    await tx
      .insert(T.couponRedemptions)
      .values({ couponId: c!.id, orderId, email: input.email, discountCents: totals.discountCents });
  }

  await tx
    .insert(T.payments)
    .values({ orderId, provider: input.paymentMethod, amountCents: totals.totalCents, status: "pending" });
  await tx
    .update(T.carts)
    .set({
      status: "converted",
      convertedOrderId: orderId,
      email: input.email,
      phone: input.phone,
      firstName: input.firstName,
      whatsappOptIn: input.whatsappOptIn,
    })
    .where(eq(T.carts.id, cartId));
  await addOrderEvent(tx, orderId, "placed", `Order placed, paying by ${input.paymentMethod.toUpperCase()}`, {
    visibleToCustomer: true,
  });
  await enqueue(tx, "order.expire", { orderId }, { runAt: expiresAt, dedupeKey: `order.expire:${orderId}` });
  if (isEft)
    await enqueue(
      tx,
      "notify.email",
      { template: "order_received_eft", orderId },
      { dedupeKey: `email:order_received_eft:${orderId}` },
    );
  await tx
    .insert(T.analyticsEvents)
    .values({ type: "order_placed", sessionId: ctx.sessionId ?? cartId, orderId });
  return { orderId, number, accessToken, totalCents: totals.totalCents, paymentMethod: input.paymentMethod };
}

export async function orderByToken(db: DbOrTx, number: string, token: string) {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.number, number));
  if (!o) return null;
  const a = Buffer.from(o.accessToken);
  const b = Buffer.from(token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return o;
}
