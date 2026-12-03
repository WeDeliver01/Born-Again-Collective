/**
 * The one place prices are worked out. The cart page, checkout and order creation all call
 * `priceCart`, so what a customer sees is what the order is created with. Pure: no database.
 * All amounts are integer cents.
 */
import { type PriceBreak, unitPriceWithBreaks } from "@/server/catalog/pricing";

export interface PricingLine {
  id: string;
  productId: string;
  variantId: string;
  /** For an add-on inside a gift box: the box line. Its quantity is per box. */
  parentId: string | null;
  quantity: number;
  variantPriceCents: number;
}

export interface PricedLine {
  id: string;
  /** Units charged: for add-ons, per-box quantity times boxes. */
  quantity: number;
  listUnitPriceCents: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface CouponRule {
  code: string;
  type: "percent" | "fixed" | "free_shipping";
  value: number;
  minSubtotalCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  usageLimit: number | null;
  usageLimitPerCustomer: number | null;
  timesUsed: number;
  active: boolean;
  /** Products the coupon applies to (already expanded from its collections). Empty means all. */
  eligibleProductIds: string[] | null;
}

export interface CouponResult {
  ok: boolean;
  reason?: string;
  discountCents: number;
  freeShipping: boolean;
}

export function priceLines(lines: PricingLine[], breaks: Map<string, PriceBreak[]>): PricedLine[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const productQty = new Map<string, number>();
  for (const l of lines)
    if (!l.parentId) productQty.set(l.productId, (productQty.get(l.productId) ?? 0) + l.quantity);
  return lines.map((l) => {
    const parent = l.parentId ? byId.get(l.parentId) : undefined;
    const quantity = parent ? l.quantity * parent.quantity : l.quantity;
    const unit = l.parentId
      ? l.variantPriceCents
      : unitPriceWithBreaks(
          l.variantPriceCents,
          breaks.get(l.productId) ?? [],
          productQty.get(l.productId) ?? 0,
        );
    return {
      id: l.id,
      quantity,
      listUnitPriceCents: l.variantPriceCents,
      unitPriceCents: unit,
      lineTotalCents: unit * quantity,
    };
  });
}

export function evaluateCoupon(
  c: CouponRule,
  ctx: { lines: (PricedLine & { productId: string })[]; now: Date; usesByThisCustomer: number },
): CouponResult {
  const none = (reason: string): CouponResult => ({
    ok: false,
    reason,
    discountCents: 0,
    freeShipping: false,
  });
  if (!c.active) return none("This code is not active.");
  if (c.startsAt && ctx.now < c.startsAt) return none("This code is not active yet.");
  if (c.endsAt && ctx.now > c.endsAt) return none("This code has expired.");
  if (c.usageLimit !== null && c.timesUsed >= c.usageLimit) return none("This code has been used up.");
  if (c.usageLimitPerCustomer !== null && ctx.usesByThisCustomer >= c.usageLimitPerCustomer)
    return none("You have already used this code.");
  const subtotal = ctx.lines.reduce((s, l) => s + l.lineTotalCents, 0);
  if (subtotal < c.minSubtotalCents)
    return none(`Spend ${(c.minSubtotalCents / 100).toFixed(2)} or more to use this code.`);
  const eligible = c.eligibleProductIds
    ? ctx.lines
        .filter((l) => c.eligibleProductIds!.includes(l.productId))
        .reduce((s, l) => s + l.lineTotalCents, 0)
    : subtotal;
  if (c.type === "free_shipping") return { ok: true, discountCents: 0, freeShipping: true };
  if (eligible === 0) return none("This code does not apply to anything in your bag.");
  const raw =
    c.type === "percent" ? Math.round((eligible * Math.min(100, Math.max(0, c.value))) / 100) : c.value;
  return { ok: true, discountCents: Math.min(raw, eligible), freeShipping: false };
}

export interface Totals {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  /** VAT included in the total, when VAT registered. Prices are VAT-inclusive. */
  taxCents: number;
  totalCents: number;
}

export function computeTotals(input: {
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  vat: { enabled: boolean; ratePercent: number };
}): Totals {
  const discount = Math.min(input.discountCents, input.subtotalCents);
  const total = input.subtotalCents - discount + input.shippingCents;
  const tax =
    input.vat.enabled && input.vat.ratePercent > 0
      ? Math.round((total * input.vat.ratePercent) / (100 + input.vat.ratePercent))
      : 0;
  return {
    subtotalCents: input.subtotalCents,
    discountCents: discount,
    shippingCents: input.shippingCents,
    taxCents: tax,
    totalCents: total,
  };
}

/** Whether the free-delivery threshold is met for a method, and how far off it is. */
export function freeShipping(
  rule: { enabled: boolean; thresholdCents: number; methods: string[] },
  subtotalAfterDiscountCents: number,
  method?: string,
): { qualifies: boolean; remainingCents: number } {
  if (!rule.enabled) return { qualifies: false, remainingCents: 0 };
  const remaining = Math.max(0, rule.thresholdCents - subtotalAfterDiscountCents);
  return {
    qualifies: remaining === 0 && (method === undefined || rule.methods.includes(method)),
    remainingCents: remaining,
  };
}
