import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import type { Address, DeliverySelection, PaymentMethod } from "@/db/schema/commerce";
import { env } from "@/env";
import { type Actor, audit } from "@/server/audit";
import { computeTotals } from "@/server/cart/pricing";
import { UserError } from "@/server/errors";
import { enqueue } from "@/server/jobs/queue";
import { addressSchema } from "@/server/orders/create";
import { addOrderEvent } from "@/server/orders/events";
import { nextNumber } from "@/server/orders/numbering";
import { availablePaymentMethods } from "@/server/payments/methods";
import { getSetting } from "@/server/settings/service";

const T = schema;

const fieldErrors = (err: z.ZodError) =>
  Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message]));

export const QUOTE_STATUSES = ["new", "quoted", "accepted", "declined", "closed"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];
export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  new: "New",
  quoted: "Quote sent",
  accepted: "Paid",
  declined: "Declined",
  closed: "Closed",
};

export const quoteRequestSchema = z.object({
  name: z.string().trim().min(2, "Required").max(120),
  email: z.email("Enter a valid email").transform((e) => e.toLowerCase()),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s()-]{9,20}$/, "Enter a valid phone number"),
  organisation: z.string().trim().max(160).default(""),
  details: z.string().trim().max(4_000).default(""),
  items: z
    .array(
      z.object({
        productId: z.uuid().optional(),
        description: z.string().trim().min(2, "Describe the item").max(200),
        quantity: z.coerce.number().int("Whole numbers").min(1, "At least 1").max(100_000),
        sizes: z.string().trim().max(300).optional(),
      }),
    )
    .min(1, "Add at least one item")
    .max(20),
  neededBy: z.union([z.iso.date(), z.literal("")]).default(""),
});
export type QuoteRequestInput = z.input<typeof quoteRequestSchema>;

/** A group or church asks for a quote. The customer and the store are both emailed. */
export async function submitQuoteRequest(db: DbOrTx, raw: QuoteRequestInput, now = new Date()) {
  const parsed = quoteRequestSchema.safeParse(raw);
  if (!parsed.success) throw new UserError("Please check the highlighted fields.", fieldErrors(parsed.error));
  const q = parsed.data;
  if (q.neededBy && new Date(`${q.neededBy}T23:59:59+02:00`) < now)
    throw new UserError("Please check the highlighted fields.", { neededBy: "Choose a date in the future" });
  const number = await nextNumber(db, "quote", now);
  const [row] = await db
    .insert(T.quoteRequests)
    .values({
      number,
      name: q.name,
      email: q.email,
      phone: q.phone,
      organisation: q.organisation,
      details: q.details,
      items: q.items,
      neededBy: q.neededBy || null,
    })
    .returning({ id: T.quoteRequests.id });
  const terms = await getSetting(db, "quotes.terms");
  const firstName = q.name.split(/\s+/)[0] ?? q.name;
  const summary = q.items
    .map((i) => `${i.quantity} x ${i.description}${i.sizes ? ` (${i.sizes})` : ""}`)
    .join("\n");
  await enqueue(
    db,
    "notify.email",
    {
      template: "quote_received",
      to: q.email,
      vars: { firstName, quoteNumber: number, responseDays: String(terms.responseDays) },
      relatedType: "quote",
      relatedId: row!.id,
    },
    { dedupeKey: `email:quote_received:${row!.id}` },
  );
  await enqueue(
    db,
    "notify.email",
    {
      template: "admin_quote_request",
      toStaff: true,
      vars: {
        quoteNumber: number,
        name: q.name,
        organisation: q.organisation || "no organisation given",
        details: [summary, q.neededBy ? `Needed by ${q.neededBy}` : "", q.details]
          .filter(Boolean)
          .join("\n\n"),
        adminUrl: `${env().APP_URL}/admin/quotes/${row!.id}`,
      },
      relatedType: "quote",
      relatedId: row!.id,
    },
    { dedupeKey: `email:admin_quote_request:${row!.id}` },
  );
  return { id: row!.id, number };
}

async function lockQuote(db: DbOrTx, id: string) {
  const [q] = await db.select().from(T.quoteRequests).where(eq(T.quoteRequests.id, id)).for("update");
  if (!q) throw new UserError("That quote request was not found.");
  return q;
}

export async function setQuoteStatus(db: DbOrTx, actor: Actor, id: string, status: QuoteStatus) {
  const q = await lockQuote(db, id);
  if (q.status === status) return;
  if (status === "accepted") throw new UserError("A quote is marked paid when its order is paid.");
  if (q.status === "accepted") throw new UserError("This quote is paid. Cancel or refund the order instead.");
  await db.update(T.quoteRequests).set({ status, updatedAt: new Date() }).where(eq(T.quoteRequests.id, id));
  await audit(db, actor, {
    action: "quote.status",
    entityType: "quote",
    entityId: id,
    before: { status: q.status },
    after: { status },
  });
}

export async function saveQuoteNotes(db: DbOrTx, actor: Actor, id: string, notes: string) {
  const q = await lockQuote(db, id);
  const text = notes.trim().slice(0, 4_000);
  await db
    .update(T.quoteRequests)
    .set({ adminNotes: text, updatedAt: new Date() })
    .where(eq(T.quoteRequests.id, id));
  await audit(db, actor, {
    action: "quote.notes",
    entityType: "quote",
    entityId: id,
    before: { adminNotes: q.adminNotes },
    after: { adminNotes: text },
  });
}

export const quoteOrderSchema = z
  .object({
    lines: z
      .array(
        z.object({
          variantId: z.uuid().optional(),
          description: z.string().trim().max(200).optional(),
          quantity: z.number().int().min(1, "At least 1").max(100_000),
          unitPriceCents: z.number().int().min(0, "Cannot be negative").max(10_000_000),
        }),
      )
      .min(1, "Add at least one line")
      .max(50),
    delivery: z.enum(["courier_guy", "pickup"]),
    shippingCents: z.number().int().min(0).max(1_000_000),
    address: addressSchema.nullable(),
    note: z.string().trim().max(1_000).default(""),
  })
  .superRefine((v, ctx) => {
    v.lines.forEach((l, i) => {
      if (!l.variantId && !l.description)
        ctx.addIssue({
          code: "custom",
          path: ["lines", i, "description"],
          message: "Choose a product or describe it",
        });
    });
    if (v.delivery === "courier_guy" && !v.address)
      ctx.addIssue({ code: "custom", path: ["address"], message: "Enter the delivery address" });
  });
export type QuoteOrderInput = z.input<typeof quoteOrderSchema>;

/**
 * Turn a quote request into an order at the prices agreed. The customer gets a link to choose how
 * to pay. Stock is held until the quote expires, like any unpaid order.
 */
export async function createQuoteOrder(
  db: DbOrTx,
  actor: Actor,
  quoteId: string,
  raw: QuoteOrderInput,
  now = new Date(),
): Promise<{ orderId: string; number: string }> {
  const parsed = quoteOrderSchema.safeParse(raw);
  if (!parsed.success) throw new UserError("Please check the highlighted fields.", fieldErrors(parsed.error));
  const input = parsed.data;
  const q = await lockQuote(db, quoteId);
  if (q.status === "accepted") throw new UserError("This quote is already paid.");
  if (q.orderId) {
    const [prev] = await db
      .select({ status: T.orders.status, number: T.orders.number })
      .from(T.orders)
      .where(eq(T.orders.id, q.orderId));
    if (prev && prev.status !== "cancelled")
      throw new UserError(
        `Order ${prev.number} is already open for this quote. Cancel it to send a new one.`,
      );
  }

  // Products, locked in id order so this cannot deadlock with a checkout.
  const variantIds = [...new Set(input.lines.flatMap((l) => (l.variantId ? [l.variantId] : [])))].sort();
  const variants = variantIds.length
    ? await db
        .select({ v: T.variants, p: T.products })
        .from(T.variants)
        .innerJoin(T.products, eq(T.products.id, T.variants.productId))
        .where(inArray(T.variants.id, variantIds))
        .orderBy(T.variants.id)
        .for("update", { of: T.variants })
    : [];
  const units = new Map<string, number>();
  for (const l of input.lines)
    if (l.variantId) units.set(l.variantId, (units.get(l.variantId) ?? 0) + l.quantity);
  for (const id of variantIds) {
    const row = variants.find((r) => r.v.id === id);
    if (!row) throw new UserError("A product on this quote no longer exists. Choose it again.");
    const want = units.get(id)!;
    if (row.v.stockMode === "tracked" && row.v.onHand - row.v.reserved < want)
      throw new UserError(
        `Only ${Math.max(0, row.v.onHand - row.v.reserved)} of ${row.p.title}${row.v.title === "Default" ? "" : ` (${row.v.title})`} available.`,
      );
  }

  const subtotal = input.lines.reduce((s, l) => s + l.quantity * l.unitPriceCents, 0);
  const vat = await getSetting(db, "tax.vat");
  const totals = computeTotals({
    subtotalCents: subtotal,
    discountCents: 0,
    shippingCents: input.shippingCents,
    vat,
  });
  if (totals.totalCents <= 0) throw new UserError("The quote total must be more than zero.");
  const terms = await getSetting(db, "quotes.terms");
  const pickup = await getSetting(db, "shipping.pickup");
  const expiresAt = new Date(now.getTime() + terms.validityDays * 86_400_000);
  const delivery: DeliverySelection =
    input.delivery === "pickup"
      ? {
          method: "pickup",
          serviceCode: "pickup",
          serviceName: "Collect from our studio",
          amountCents: input.shippingCents,
          fallback: false,
        }
      : {
          method: "courier_guy",
          serviceCode: "quote",
          serviceName: "The Courier Guy, door to door",
          amountCents: input.shippingCents,
          fallback: true,
        };
  if (input.delivery === "pickup" && !pickup.enabled && !pickup.address)
    throw new UserError("Add your studio address in Business rules before offering collection.");

  // The customer record for this email, without accepting terms on their behalf.
  const [first, ...rest] = q.name.split(/\s+/);
  const [existing] = await db
    .select({ id: T.customers.id })
    .from(T.customers)
    .where(eq(T.customers.email, q.email));
  const customerId =
    existing?.id ??
    (
      await db
        .insert(T.customers)
        .values({ email: q.email, firstName: first ?? "", lastName: rest.join(" "), phone: q.phone })
        .onConflictDoUpdate({ target: T.customers.email, set: { updatedAt: now } })
        .returning({ id: T.customers.id })
    )[0]!.id;

  const number = await nextNumber(db, "order", now);
  const [order] = await db
    .insert(T.orders)
    .values({
      number,
      accessToken: randomBytes(24).toString("base64url"),
      customerId,
      email: q.email,
      phone: q.phone,
      firstName: first ?? q.name,
      lastName: rest.join(" "),
      status: "pending_payment",
      paymentMethod: null,
      delivery,
      shippingAddress: input.delivery === "pickup" ? null : (input.address as Address),
      ...totals,
      customerNote: input.note,
      source: "quote",
      quoteRequestId: q.id,
      expiresAt,
      createdAt: now,
    })
    .returning({ id: T.orders.id });
  const orderId = order!.id;

  for (const [i, l] of input.lines.entries()) {
    const row = l.variantId ? variants.find((r) => r.v.id === l.variantId) : undefined;
    await db.insert(T.orderLines).values({
      orderId,
      productId: row?.p.id ?? null,
      variantId: row?.v.id ?? null,
      kind: row?.p.kind ?? "custom",
      productTitle: row?.p.title ?? l.description!,
      variantTitle: row && row.v.title !== "Default" ? row.v.title : "",
      sku: row?.v.sku ?? "",
      quantity: l.quantity,
      listUnitPriceCents: row?.v.priceCents ?? l.unitPriceCents,
      unitPriceCents: l.unitPriceCents,
      lineTotalCents: l.quantity * l.unitPriceCents,
      returnable: row?.p.kind === "standard",
      weightGrams: row?.v.weightGrams ?? row?.p.weightGrams ?? 0,
      leadTimeDays: row?.v.leadTimeDays ?? 0,
      position: i,
    });
  }
  for (const id of variantIds) {
    const row = variants.find((r) => r.v.id === id)!;
    if (row.v.stockMode !== "tracked") continue;
    const want = units.get(id)!;
    await db
      .update(T.variants)
      .set({ reserved: sql`${T.variants.reserved} + ${want}` })
      .where(eq(T.variants.id, id));
    await db.insert(T.stockReservations).values({ orderId, variantId: id, quantity: want });
  }

  await db
    .update(T.quoteRequests)
    .set({ status: "quoted", orderId, updatedAt: now })
    .where(eq(T.quoteRequests.id, q.id));
  await addOrderEvent(db, orderId, "placed", `Quote ${q.number} sent for payment`, {
    visibleToCustomer: true,
  });
  await enqueue(db, "order.expire", { orderId }, { runAt: expiresAt, dedupeKey: `order.expire:${orderId}` });
  await enqueue(
    db,
    "notify.email",
    { template: "quote_sent", orderId, vars: { quoteNumber: q.number } },
    { dedupeKey: `email:quote_sent:${orderId}` },
  );
  await audit(db, actor, {
    action: "quote.order",
    entityType: "quote",
    entityId: q.id,
    after: { orderId, number, totalCents: totals.totalCents },
  });
  return { orderId, number };
}

/**
 * The customer picks how to pay a quote order. EFT moves it to awaiting EFT and sends the bank
 * details; a gateway leaves it pending until the gateway confirms. The quote's expiry stays.
 */
export async function chooseQuotePayment(
  db: DbOrTx,
  orderId: string,
  method: PaymentMethod,
): Promise<"eft" | "gateway"> {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId)).for("update");
  if (o?.source !== "quote") throw new UserError("This order cannot be paid here.");
  if (o.status !== "pending_payment" || o.paymentStatus !== "unpaid")
    throw new UserError("This quote is no longer waiting for payment.");
  if (o.expiresAt && o.expiresAt < new Date())
    throw new UserError("This quote has expired. Please ask us for a new one.");
  if (!(await availablePaymentMethods(db)).includes(method))
    throw new UserError("That payment method is not available. Please choose another.");
  await db
    .update(T.orders)
    .set({ paymentMethod: method, updatedAt: new Date() })
    .where(eq(T.orders.id, orderId));
  if (method !== "eft") return "gateway";
  await db
    .update(T.payments)
    .set({ status: "cancelled", failureReason: "Customer chose EFT", updatedAt: new Date() })
    .where(and(eq(T.payments.orderId, orderId), eq(T.payments.status, "pending")));
  await db
    .insert(T.payments)
    .values({ orderId, provider: "eft", amountCents: o.totalCents, status: "pending" });
  await db.update(T.orders).set({ status: "awaiting_eft" }).where(eq(T.orders.id, orderId));
  await addOrderEvent(db, orderId, "eft_chosen", "Paying by EFT", { visibleToCustomer: true });
  await enqueue(
    db,
    "notify.email",
    { template: "order_received_eft", orderId },
    { dedupeKey: `email:order_received_eft:${orderId}` },
  );
  return "eft";
}
