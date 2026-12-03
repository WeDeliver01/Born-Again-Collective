import { describe, expect, it } from "vitest";
import {
  type CouponRule,
  computeTotals,
  evaluateCoupon,
  freeShipping,
  priceLines,
} from "@/server/cart/pricing";

const line = (
  id: string,
  productId: string,
  quantity: number,
  price: number,
  parentId: string | null = null,
) => ({
  id,
  productId,
  variantId: `${id}v`,
  parentId,
  quantity,
  variantPriceCents: price,
});

const coupon = (over: Partial<CouponRule> = {}): CouponRule => ({
  code: "X",
  type: "percent",
  value: 10,
  minSubtotalCents: 0,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  usageLimitPerCustomer: null,
  timesUsed: 0,
  active: true,
  eligibleProductIds: null,
  ...over,
});

describe("priceLines", () => {
  it("applies price breaks across sizes of the same product", () => {
    const priced = priceLines(
      [line("a", "tee", 6, 35_000), line("b", "tee", 5, 37_000)],
      new Map([["tee", [{ minQty: 10, unitPriceCents: 30_000 }]]]),
    );
    expect(priced.map((p) => p.unitPriceCents)).toEqual([30_000, 30_000]);
    expect(priced[1]!.lineTotalCents).toBe(150_000);
  });

  it("never raises a price with a break", () => {
    const [p] = priceLines(
      [line("a", "tee", 12, 25_000)],
      new Map([["tee", [{ minQty: 10, unitPriceCents: 30_000 }]]]),
    );
    expect(p!.unitPriceCents).toBe(25_000);
  });

  it("multiplies add-on quantity by the number of boxes", () => {
    const priced = priceLines(
      [line("box", "gift", 2, 80_000), line("candle", "c", 1, 12_000, "box")],
      new Map(),
    );
    expect(priced[1]).toMatchObject({ quantity: 2, lineTotalCents: 24_000 });
  });
});

describe("evaluateCoupon", () => {
  const lines = [{ ...priceLines([line("a", "tee", 2, 30_000)], new Map())[0]!, productId: "tee" }];
  const now = new Date("2026-12-03T10:00:00Z");

  it("percent off the eligible subtotal", () => {
    expect(evaluateCoupon(coupon(), { lines, now, usesByThisCustomer: 0 })).toMatchObject({
      ok: true,
      discountCents: 6_000,
    });
  });

  it("caps a fixed discount at the eligible subtotal", () => {
    expect(
      evaluateCoupon(coupon({ type: "fixed", value: 1_000_000 }), { lines, now, usesByThisCustomer: 0 })
        .discountCents,
    ).toBe(60_000);
  });

  it("rejects expired, used up, per-customer and minimum spend", () => {
    expect(
      evaluateCoupon(coupon({ endsAt: new Date("2026-12-01") }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
    expect(
      evaluateCoupon(coupon({ usageLimit: 5, timesUsed: 5 }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
    expect(
      evaluateCoupon(coupon({ usageLimitPerCustomer: 1 }), { lines, now, usesByThisCustomer: 1 }).ok,
    ).toBe(false);
    expect(
      evaluateCoupon(coupon({ minSubtotalCents: 100_000 }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
  });

  it("only discounts eligible products", () => {
    expect(
      evaluateCoupon(coupon({ eligibleProductIds: ["other"] }), { lines, now, usesByThisCustomer: 0 }).ok,
    ).toBe(false);
  });

  it("free shipping coupons discount nothing but flag delivery", () => {
    expect(
      evaluateCoupon(coupon({ type: "free_shipping" }), { lines, now, usesByThisCustomer: 0 }),
    ).toMatchObject({ ok: true, discountCents: 0, freeShipping: true });
  });
});

describe("totals", () => {
  it("VAT is included in the total, not added", () => {
    const t = computeTotals({
      subtotalCents: 100_000,
      discountCents: 0,
      shippingCents: 15_000,
      vat: { enabled: true, ratePercent: 15 },
    });
    expect(t.totalCents).toBe(115_000);
    expect(t.taxCents).toBe(15_000);
  });

  it("no VAT line when not registered", () => {
    expect(
      computeTotals({
        subtotalCents: 100_000,
        discountCents: 0,
        shippingCents: 0,
        vat: { enabled: false, ratePercent: 15 },
      }).taxCents,
    ).toBe(0);
  });

  it("free shipping threshold by method", () => {
    const rule = { enabled: true, thresholdCents: 100_000, methods: ["pudo"] };
    expect(freeShipping(rule, 120_000, "pudo").qualifies).toBe(true);
    expect(freeShipping(rule, 120_000, "courier_guy").qualifies).toBe(false);
    expect(freeShipping(rule, 80_000).remainingCents).toBe(20_000);
  });
});
