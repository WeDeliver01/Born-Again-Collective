import { describe, expect, it } from "vitest";
import { availableQuantity, stockMessage, unitPriceWithBreaks } from "@/server/catalog/pricing";
import { optionCombinations, slugify, variantTitle } from "@/server/catalog/slug";

describe("catalogue helpers", () => {
  it("slugifies titles", () => {
    expect(slugify("  Faith & Grace Tee  ")).toBe("faith-and-grace-tee");
    expect(slugify("Baptism Shirt – Crème")).toBe("baptism-shirt-creme");
  });

  it("builds every option combination", () => {
    const combos = optionCombinations([
      { name: "Size", values: ["S", "M"] },
      { name: "Colour", values: ["Black", "White"] },
    ]);
    expect(combos).toHaveLength(4);
    expect(combos[3]).toEqual({ Size: "M", Colour: "White" });
    expect(optionCombinations([])).toEqual([{}]);
    expect(variantTitle({ Size: "M", Colour: "Black" }, ["Size", "Colour"])).toBe("M / Black");
    expect(variantTitle({}, [])).toBe("Default");
  });

  it("applies the best price break without ever raising a price", () => {
    const breaks = [
      { minQty: 10, unitPriceCents: 30_000 },
      { minQty: 50, unitPriceCents: 25_000 },
    ];
    expect(unitPriceWithBreaks(35_000, breaks, 9)).toBe(35_000);
    expect(unitPriceWithBreaks(35_000, breaks, 10)).toBe(30_000);
    expect(unitPriceWithBreaks(35_000, breaks, 75)).toBe(25_000);
    expect(unitPriceWithBreaks(20_000, breaks, 75)).toBe(20_000);
  });

  it("describes stock", () => {
    expect(availableQuantity({ stockMode: "tracked", onHand: 5, reserved: 2, leadTimeDays: 0 })).toBe(3);
    expect(stockMessage({ stockMode: "tracked", onHand: 2, reserved: 2, leadTimeDays: 0 }).tone).toBe("out");
    expect(stockMessage({ stockMode: "tracked", onHand: 4, reserved: 0, leadTimeDays: 0 }).text).toBe(
      "Only 4 left",
    );
    expect(
      stockMessage({ stockMode: "made_to_order", onHand: 0, reserved: 0, leadTimeDays: 7 }).text,
    ).toMatch(/7 days/);
  });
});
