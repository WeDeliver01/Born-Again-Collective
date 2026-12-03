import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import type { Personalisation } from "@/db/schema/commerce";
import { availableQuantity, stockMessage } from "@/server/catalog/pricing";
import { UserError } from "@/server/errors";
import { getSetting } from "@/server/settings/service";
import type { MediaRef } from "@/ui/media";
import {
  type CouponRule,
  computeTotals,
  evaluateCoupon,
  freeShipping,
  priceLines,
  type Totals,
} from "./pricing";

const T = schema;

export class CartError extends UserError {}

export const addToCartSchema = z.object({
  variantId: z.uuid(),
  quantity: z.number().int().min(1).max(10_000),
  baptism: z.object({ quoteId: z.uuid(), date: z.iso.date() }).optional(),
  giftMessage: z.string().trim().max(1_000).optional(),
  addons: z
    .array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(0).max(100) }))
    .max(20)
    .default([]),
});
export type AddToCartInput = z.input<typeof addToCartSchema>;

async function createCart(db: DbOrTx, customerId: string | null): Promise<string> {
  const [c] = await db.insert(T.carts).values({ customerId }).returning({ id: T.carts.id });
  return c!.id;
}

/** An active cart with this id, or a new one. Converted carts are never reused. */
export async function ensureCart(
  db: DbOrTx,
  cartId: string | null,
  customerId: string | null = null,
): Promise<string> {
  if (cartId) {
    const [c] = await db
      .select({ id: T.carts.id })
      .from(T.carts)
      .where(and(eq(T.carts.id, cartId), eq(T.carts.status, "active")));
    if (c) return c.id;
  }
  return createCart(db, customerId);
}

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Units of a variant already in the cart, counting add-ons at per-box quantity times boxes. */
async function unitsInCart(
  db: DbOrTx,
  cartId: string,
  variantId: string,
  excludeLineId?: string,
): Promise<number> {
  const rows = await db
    .select({
      id: T.cartLines.id,
      variantId: T.cartLines.variantId,
      quantity: T.cartLines.quantity,
      parentLineId: T.cartLines.parentLineId,
    })
    .from(T.cartLines)
    .where(eq(T.cartLines.cartId, cartId));
  const byId = new Map(rows.map((r) => [r.id, r]));
  let n = 0;
  for (const r of rows) {
    if (r.variantId !== variantId || r.id === excludeLineId || r.parentLineId === excludeLineId) continue;
    n += r.parentLineId ? r.quantity * (byId.get(r.parentLineId)?.quantity ?? 0) : r.quantity;
  }
  return n;
}

async function sellableVariant(db: DbOrTx, variantId: string) {
  const [row] = await db
    .select({ v: T.variants, p: T.products })
    .from(T.variants)
    .innerJoin(T.products, eq(T.products.id, T.variants.productId))
    .where(and(eq(T.variants.id, variantId), eq(T.variants.active, true), eq(T.products.status, "active")));
  if (!row) throw new CartError("This item is no longer available.");
  return row;
}

function assertStock(
  v: {
    stockMode: "tracked" | "made_to_order" | "untracked";
    onHand: number;
    reserved: number;
    leadTimeDays: number;
    title: string;
  },
  wanted: number,
  label: string,
) {
  const available = availableQuantity(v);
  if (wanted > available) {
    throw new CartError(
      available <= 0 ? `${label} is sold out.` : `Only ${available} of ${label} available.`,
    );
  }
}

export async function addToCart(db: DbOrTx, cartId: string, raw: AddToCartInput): Promise<void> {
  const parsed = addToCartSchema.safeParse(raw);
  if (!parsed.success) throw new CartError("Please choose your options again.");
  const input = parsed.data;
  const { v, p } = await sellableVariant(db, input.variantId);
  if (p.kind === "addon") throw new CartError("Add-ons are added with a gift box.");
  const limits = await getSetting(db, "orders.limits");

  const personalisation: Personalisation = {};
  if (p.kind === "baptism") {
    if (!input.baptism) throw new CartError("Choose a quote and enter the baptism date.");
    const [q] = await db
      .select()
      .from(T.baptismQuotes)
      .where(
        and(
          eq(T.baptismQuotes.id, input.baptism.quoteId),
          eq(T.baptismQuotes.productId, p.id),
          eq(T.baptismQuotes.active, true),
        ),
      );
    if (!q) throw new CartError("That quote is no longer offered. Please choose another.");
    personalisation.baptism = { quoteId: q.id, quoteText: q.text, date: input.baptism.date };
  }
  const addons = p.kind === "gift_box" ? input.addons.filter((a) => a.quantity > 0) : [];
  if (p.kind === "gift_box") {
    const { maxLength } = await getSetting(db, "gifting.message");
    if (input.giftMessage && input.giftMessage.length > maxLength)
      throw new CartError(`Gift messages can be up to ${maxLength} characters.`);
    if (input.giftMessage) personalisation.giftMessage = input.giftMessage;
  }

  const addonRows = addons.length
    ? await db
        .select({ v: T.variants, link: T.productAddons, title: T.products.title })
        .from(T.variants)
        .innerJoin(
          T.productAddons,
          and(eq(T.productAddons.addonProductId, T.variants.productId), eq(T.productAddons.productId, p.id)),
        )
        .innerJoin(T.products, eq(T.products.id, T.variants.productId))
        .where(
          and(
            inArray(
              T.variants.id,
              addons.map((a) => a.variantId),
            ),
            eq(T.variants.active, true),
            eq(T.products.status, "active"),
          ),
        )
    : [];
  for (const a of addons) {
    const row = addonRows.find((r) => r.v.id === a.variantId);
    if (!row) throw new CartError("An add-on is no longer available. Please choose again.");
    if (a.quantity > row.link.maxQuantity)
      throw new CartError(`Up to ${row.link.maxQuantity} of ${row.title} per box.`);
  }

  // Lines with personalisation or add-ons stay separate; plain lines of the same variant merge.
  const mergeable = addons.length === 0;
  const existing = mergeable
    ? (
        await db
          .select()
          .from(T.cartLines)
          .where(
            and(
              eq(T.cartLines.cartId, cartId),
              eq(T.cartLines.variantId, v.id),
              isNull(T.cartLines.parentLineId),
            ),
          )
      ).find((l) => sameJson(l.personalisation, personalisation))
    : undefined;
  const hasChildren = existing
    ? (
        await db
          .select({ id: T.cartLines.id })
          .from(T.cartLines)
          .where(eq(T.cartLines.parentLineId, existing.id))
          .limit(1)
      ).length > 0
    : false;
  const target = existing && !hasChildren ? existing : undefined;
  const newQty = (target?.quantity ?? 0) + input.quantity;
  if (newQty > limits.maxQuantityPerLine)
    throw new CartError(
      `You can order up to ${limits.maxQuantityPerLine} of one item. For more, ask us for a group quote.`,
    );

  const label = v.title === "Default" ? p.title : `${p.title} (${v.title})`;
  assertStock(v, (await unitsInCart(db, cartId, v.id)) + input.quantity, label);
  for (const a of addons) {
    const row = addonRows.find((r) => r.v.id === a.variantId)!;
    assertStock(row.v, (await unitsInCart(db, cartId, row.v.id)) + a.quantity * input.quantity, row.title);
  }

  if (target) {
    await db.update(T.cartLines).set({ quantity: newQty }).where(eq(T.cartLines.id, target.id));
  } else {
    const [line] = await db
      .insert(T.cartLines)
      .values({ cartId, variantId: v.id, quantity: input.quantity, personalisation })
      .returning({ id: T.cartLines.id });
    if (addons.length) {
      await db.insert(T.cartLines).values(
        addons.map((a) => ({
          cartId,
          variantId: a.variantId,
          quantity: a.quantity,
          parentLineId: line!.id,
        })),
      );
    }
  }
  await touch(db, cartId);
}

async function touch(db: DbOrTx, cartId: string) {
  await db
    .update(T.carts)
    .set({ lastActivityAt: new Date(), recoveryStage: 0 })
    .where(eq(T.carts.id, cartId));
}

export async function updateLineQuantity(
  db: DbOrTx,
  cartId: string,
  lineId: string,
  quantity: number,
): Promise<void> {
  const [line] = await db
    .select()
    .from(T.cartLines)
    .where(and(eq(T.cartLines.id, lineId), eq(T.cartLines.cartId, cartId), isNull(T.cartLines.parentLineId)));
  if (!line) return;
  if (!Number.isInteger(quantity) || quantity <= 0) {
    await db
      .delete(T.cartLines)
      .where(
        and(
          eq(T.cartLines.cartId, cartId),
          sql`(${T.cartLines.id} = ${lineId} OR ${T.cartLines.parentLineId} = ${lineId})`,
        ),
      );
    await touch(db, cartId);
    return;
  }
  const limits = await getSetting(db, "orders.limits");
  if (quantity > limits.maxQuantityPerLine)
    throw new CartError(`You can order up to ${limits.maxQuantityPerLine} of one item.`);
  if (quantity > line.quantity) {
    const { v, p } = await sellableVariant(db, line.variantId);
    assertStock(v, (await unitsInCart(db, cartId, v.id, lineId)) + quantity, p.title);
    const children = await db.select().from(T.cartLines).where(eq(T.cartLines.parentLineId, lineId));
    for (const c of children) {
      const { v: cv, p: cp } = await sellableVariant(db, c.variantId);
      assertStock(cv, (await unitsInCart(db, cartId, cv.id, lineId)) + c.quantity * quantity, cp.title);
    }
  }
  await db.update(T.cartLines).set({ quantity }).where(eq(T.cartLines.id, lineId));
  await touch(db, cartId);
}

/** Turn a coupon row into rules, expanding its collections to products. */
export async function couponRule(db: DbOrTx, c: typeof T.coupons.$inferSelect): Promise<CouponRule> {
  let eligible: string[] | null = null;
  if (c.productIds.length || c.collectionIds.length) {
    eligible = [...c.productIds];
    if (c.collectionIds.length) {
      const manual = await db
        .select({ productId: T.collectionProducts.productId })
        .from(T.collectionProducts)
        .where(inArray(T.collectionProducts.collectionId, c.collectionIds));
      eligible.push(...manual.map((m) => m.productId));
      const rules = await db
        .select()
        .from(T.collections)
        .where(and(inArray(T.collections.id, c.collectionIds), eq(T.collections.kind, "rule")));
      for (const r of rules) {
        const conds = [];
        if (r.rule.kinds?.length)
          conds.push(
            inArray(T.products.kind, r.rule.kinds as ("standard" | "baptism" | "gift_box" | "addon")[]),
          );
        if (r.rule.tags?.length) conds.push(sql`${T.products.tags} && ${sql.param(r.rule.tags)}::text[]`);
        if (!conds.length) continue;
        const ps = await db
          .select({ id: T.products.id })
          .from(T.products)
          .where(and(...conds));
        eligible.push(...ps.map((x) => x.id));
      }
    }
  }
  return { ...c, eligibleProductIds: eligible };
}

export async function findCoupon(db: DbOrTx, code: string) {
  const [c] = await db.select().from(T.coupons).where(eq(T.coupons.code, code.trim().toUpperCase()));
  return c ?? null;
}

export async function couponUses(db: DbOrTx, couponId: string, email: string): Promise<number> {
  if (!email) return 0;
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(T.couponRedemptions)
    .where(
      and(eq(T.couponRedemptions.couponId, couponId), eq(T.couponRedemptions.email, email.toLowerCase())),
    );
  return r?.n ?? 0;
}

export interface CartLineView {
  id: string;
  parentId: string | null;
  productId: string;
  productSlug: string;
  productTitle: string;
  kind: string;
  variantId: string;
  variantTitle: string;
  sku: string;
  /** As stored: per box for add-ons. */
  quantity: number;
  /** Units charged. */
  units: number;
  listUnitPriceCents: number;
  unitPriceCents: number;
  lineTotalCents: number;
  personalisation: Personalisation;
  image: MediaRef | null;
  returnable: boolean;
  weightGrams: number;
  leadTimeDays: number;
  stock: { tone: "ok" | "low" | "out" | "lead"; text: string };
  /** Set when the line cannot be bought as it stands. */
  problem: string | null;
}

export interface CartView {
  id: string;
  email: string;
  phone: string;
  firstName: string;
  whatsappOptIn: boolean;
  customerId: string | null;
  lines: CartLineView[];
  itemCount: number;
  coupon: { code: string; ok: boolean; message: string; freeShipping: boolean } | null;
  totals: Totals;
  freeShipping: { enabled: boolean; remainingCents: number; thresholdCents: number; methods: string[] };
  minimumOrderCents: number;
  weightGrams: number;
  hasProblems: boolean;
}

/**
 * Load and price a cart. `email` overrides the cart's own email for per-customer coupon limits
 * (checkout passes what the customer typed). Shipping is added by checkout.
 */
export async function loadCart(
  db: DbOrTx,
  cartId: string,
  opts: { email?: string; shippingCents?: number; now?: Date } = {},
): Promise<CartView | null> {
  const [cart] = await db
    .select()
    .from(T.carts)
    .where(and(eq(T.carts.id, cartId), eq(T.carts.status, "active")));
  if (!cart) return null;
  const rows = await db
    .select({ l: T.cartLines, v: T.variants, p: T.products })
    .from(T.cartLines)
    .innerJoin(T.variants, eq(T.variants.id, T.cartLines.variantId))
    .innerJoin(T.products, eq(T.products.id, T.variants.productId))
    .where(eq(T.cartLines.cartId, cartId))
    .orderBy(asc(T.cartLines.createdAt));
  const productIds = [...new Set(rows.map((r) => r.p.id))];
  const [breakRows, imageRows, settings] = await Promise.all([
    productIds.length
      ? db.select().from(T.priceBreaks).where(inArray(T.priceBreaks.productId, productIds))
      : Promise.resolve([]),
    productIds.length
      ? db
          .select({
            productId: T.productImages.productId,
            optionValue: T.productImages.optionValue,
            media: T.media,
          })
          .from(T.productImages)
          .innerJoin(T.media, eq(T.media.id, T.productImages.mediaId))
          .where(inArray(T.productImages.productId, productIds))
          .orderBy(asc(T.productImages.position))
      : Promise.resolve([]),
    Promise.all([
      getSetting(db, "shipping.free_threshold"),
      getSetting(db, "tax.vat"),
      getSetting(db, "orders.limits"),
      getSetting(db, "inventory.defaults"),
    ]),
  ]);
  const [freeRule, vat, limits, invDefaults] = settings;
  const breaks = new Map<string, { minQty: number; unitPriceCents: number }[]>();
  for (const b of breakRows) breaks.set(b.productId, [...(breaks.get(b.productId) ?? []), b]);

  // Orphaned add-ons (box removed while add-on lingered) are ignored.
  const ids = new Set(rows.map((r) => r.l.id));
  const valid = rows.filter((r) => !r.l.parentLineId || ids.has(r.l.parentLineId));
  const priced = priceLines(
    valid.map((r) => ({
      id: r.l.id,
      productId: r.p.id,
      variantId: r.v.id,
      parentId: r.l.parentLineId,
      quantity: r.l.quantity,
      variantPriceCents: r.v.priceCents,
    })),
    breaks,
  );
  const unitsByVariant = new Map<string, number>();
  for (const [i, r] of valid.entries())
    unitsByVariant.set(r.v.id, (unitsByVariant.get(r.v.id) ?? 0) + priced[i]!.quantity);

  const lines: CartLineView[] = valid.map((r, i) => {
    const pr = priced[i]!;
    const img =
      imageRows.find(
        (x) => x.productId === r.p.id && x.optionValue && Object.values(r.v.options).includes(x.optionValue),
      ) ?? imageRows.find((x) => x.productId === r.p.id);
    let problem: string | null = null;
    if (!r.v.active || r.p.status !== "active") problem = "No longer available. Please remove it.";
    else if ((unitsByVariant.get(r.v.id) ?? 0) > availableQuantity(r.v)) {
      const a = availableQuantity(r.v);
      problem = a <= 0 ? "Sold out. Please remove it." : `Only ${a} available. Please lower the quantity.`;
    }
    return {
      id: r.l.id,
      parentId: r.l.parentLineId,
      productId: r.p.id,
      productSlug: r.p.slug,
      productTitle: r.p.title,
      kind: r.p.kind,
      variantId: r.v.id,
      variantTitle: r.v.title === "Default" ? "" : r.v.title,
      sku: r.v.sku,
      quantity: r.l.quantity,
      units: pr.quantity,
      listUnitPriceCents: pr.listUnitPriceCents,
      unitPriceCents: pr.unitPriceCents,
      lineTotalCents: pr.lineTotalCents,
      personalisation: r.l.personalisation,
      image: img
        ? {
            id: img.media.id,
            widths: img.media.widths,
            width: img.media.width,
            height: img.media.height,
            alt: r.p.title,
          }
        : null,
      returnable: r.p.returnable,
      weightGrams: r.v.weightGrams ?? r.p.weightGrams,
      leadTimeDays: r.v.stockMode === "made_to_order" ? r.v.leadTimeDays : 0,
      stock: stockMessage(r.v, r.v.lowStockThreshold ?? invDefaults.lowStockThreshold),
      problem,
    };
  });

  const subtotal = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  let discount = 0;
  let couponView: CartView["coupon"] = null;
  if (cart.couponCode) {
    const c = await findCoupon(db, cart.couponCode);
    if (!c)
      couponView = {
        code: cart.couponCode,
        ok: false,
        message: "This code no longer exists.",
        freeShipping: false,
      };
    else {
      const res = evaluateCoupon(await couponRule(db, c), {
        lines: lines.map((l) => ({
          id: l.id,
          productId: l.productId,
          quantity: l.units,
          listUnitPriceCents: l.listUnitPriceCents,
          unitPriceCents: l.unitPriceCents,
          lineTotalCents: l.lineTotalCents,
        })),
        now: opts.now ?? new Date(),
        usesByThisCustomer: await couponUses(db, c.id, opts.email ?? cart.email),
      });
      discount = res.discountCents;
      couponView = {
        code: c.code,
        ok: res.ok,
        message: res.ok
          ? res.freeShipping
            ? "Free delivery applied"
            : "Discount applied"
          : (res.reason ?? "Not valid"),
        freeShipping: res.freeShipping,
      };
    }
  }
  const totals = computeTotals({
    subtotalCents: subtotal,
    discountCents: discount,
    shippingCents: opts.shippingCents ?? 0,
    vat,
  });
  const fs = freeShipping(freeRule, totals.subtotalCents - totals.discountCents);
  return {
    id: cart.id,
    email: cart.email,
    phone: cart.phone,
    firstName: cart.firstName,
    whatsappOptIn: cart.whatsappOptIn,
    customerId: cart.customerId,
    lines,
    itemCount: lines.filter((l) => !l.parentId).reduce((s, l) => s + l.quantity, 0),
    coupon: couponView,
    totals,
    freeShipping: {
      enabled: freeRule.enabled,
      remainingCents: fs.remainingCents,
      thresholdCents: freeRule.thresholdCents,
      methods: freeRule.methods,
    },
    minimumOrderCents: limits.minimumOrderCents,
    weightGrams: lines.reduce((s, l) => s + l.weightGrams * l.units, 0),
    hasProblems: lines.some((l) => l.problem !== null),
  };
}

export async function applyCouponCode(db: DbOrTx, cartId: string, code: string): Promise<string> {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed) {
    await db.update(T.carts).set({ couponCode: null }).where(eq(T.carts.id, cartId));
    return "Code removed";
  }
  const c = await findCoupon(db, trimmed);
  if (!c?.active) throw new CartError("That code is not valid.");
  await db
    .update(T.carts)
    .set({ couponCode: c.code, lastActivityAt: new Date() })
    .where(eq(T.carts.id, cartId));
  const view = await loadCart(db, cartId);
  if (view?.coupon && !view.coupon.ok) {
    await db.update(T.carts).set({ couponCode: null }).where(eq(T.carts.id, cartId));
    throw new CartError(view.coupon.message);
  }
  return view?.coupon?.message ?? "Code applied";
}
