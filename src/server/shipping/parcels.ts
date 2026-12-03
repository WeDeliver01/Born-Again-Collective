import type { Parcel } from "./types";

export interface PackItem {
  productId: string | null;
  units: number;
  /** Weight of one unit. */
  weightGrams: number;
}

export interface PackProduct {
  id: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

export interface PackBox {
  name: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  maxWeightGrams: number;
  emptyWeightGrams: number;
}

interface Unit {
  dims: [number, number, number];
  volume: number;
  weight: number;
}

const sortDesc = (d: number[]) => [...d].sort((a, b) => b - a) as [number, number, number];
const fitsDims = (box: number[], item: number[]) => box.every((b, i) => b >= (item[i] ?? 0));

/**
 * Parcels for a courier quote or booking.
 *
 * With packaging set up in Admin > Shipping, everything goes in the smallest box that takes the
 * weight, the volume and the largest item; if nothing fits one box, units are packed first fit
 * into as few of the largest boxes as needed. Without packaging, one parcel sized from the items.
 * Volumes are compared with 15% headroom because folded shirts never pack perfectly.
 */
export function buildParcels(items: PackItem[], products: PackProduct[], boxes: PackBox[] = []): Parcel[] {
  const units: Unit[] = [];
  for (const item of items) {
    const p = products.find((x) => x.id === item.productId);
    const dims = sortDesc([
      Math.max(p?.lengthMm ?? 0, 50),
      Math.max(p?.widthMm ?? 0, 50),
      Math.max(p?.heightMm ?? 0, 10),
    ]);
    for (let i = 0; i < item.units; i++)
      units.push({ dims, volume: dims[0] * dims[1] * dims[2], weight: Math.max(item.weightGrams, 0) });
  }
  if (!units.length) return [{ weightGrams: 100, lengthMm: 100, widthMm: 100, heightMm: 20 }];

  const usable = boxes
    .map((b) => ({ ...b, dims: sortDesc([b.lengthMm, b.widthMm, b.heightMm]) }))
    .map((b) => ({ ...b, volume: b.dims[0] * b.dims[1] * b.dims[2] }))
    .sort((a, b) => a.volume - b.volume);

  if (!usable.length) return [looseParcel(units)];

  const asParcel = (box: (typeof usable)[number], packed: Unit[]): Parcel => ({
    lengthMm: box.lengthMm,
    widthMm: box.widthMm,
    heightMm: box.heightMm,
    weightGrams: Math.max(box.emptyWeightGrams + packed.reduce((s, u) => s + u.weight, 0), 100),
    description: box.name,
  });
  const fits = (box: (typeof usable)[number], packed: Unit[]) =>
    box.emptyWeightGrams + packed.reduce((s, u) => s + u.weight, 0) <= box.maxWeightGrams &&
    packed.reduce((s, u) => s + u.volume, 0) * 1.15 <= box.volume &&
    packed.every((u) => fitsDims(box.dims, u.dims));

  const single = usable.find((b) => fits(b, units));
  if (single) return [asParcel(single, units)];

  // First fit decreasing into the largest box. A unit too big for any box ships on its own.
  const largest = usable.at(-1)!;
  const bins: Unit[][] = [];
  const loose: Unit[] = [];
  for (const u of [...units].sort((a, b) => b.volume - a.volume || b.weight - a.weight)) {
    if (!fits(largest, [u])) {
      loose.push(u);
      continue;
    }
    const bin = bins.find((b) => fits(largest, [...b, u]));
    if (bin) bin.push(u);
    else bins.push([u]);
  }
  return [
    ...bins.map((b) => asParcel(usable.find((box) => fits(box, b)) ?? largest, b)),
    ...loose.map((u) => looseParcel([u])),
  ];
}

/** One parcel sized from the items themselves: the largest footprint, stacked heights. */
function looseParcel(units: Unit[]): Parcel {
  let l = 0;
  let w = 0;
  let h = 0;
  let weight = 0;
  for (const u of units) {
    l = Math.max(l, u.dims[0]);
    w = Math.max(w, u.dims[1]);
    h += u.dims[2];
    weight += u.weight;
  }
  return {
    weightGrams: Math.max(weight, 100),
    lengthMm: Math.max(l, 100),
    widthMm: Math.max(w, 100),
    heightMm: Math.min(Math.max(h, 20), 600),
  };
}
