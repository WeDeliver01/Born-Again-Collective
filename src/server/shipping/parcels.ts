import type { CartView } from "@/server/cart/service";
import type { Parcel } from "./types";

/**
 * Parcels for a courier quote. Phase 4 adds the packaging table; until then everything ships in one
 * parcel sized by the largest item and the total weight.
 */
export function buildParcels(
  cart: Pick<CartView, "lines">,
  products: { id: string; lengthMm: number; widthMm: number; heightMm: number }[],
): Parcel[] {
  let weight = 0;
  let l = 0;
  let w = 0;
  let h = 0;
  for (const line of cart.lines) {
    const p = products.find((x) => x.id === line.productId);
    weight += line.weightGrams * line.units;
    if (p) {
      l = Math.max(l, p.lengthMm);
      w = Math.max(w, p.widthMm);
      h += p.heightMm * line.units;
    }
  }
  return [
    {
      weightGrams: Math.max(weight, 100),
      lengthMm: Math.max(l, 100),
      widthMm: Math.max(w, 100),
      heightMm: Math.min(Math.max(h, 20), 600),
    },
  ];
}
