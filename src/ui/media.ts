export interface MediaRef {
  id: string;
  widths: number[];
  width: number;
  height: number;
  alt?: string;
}

export function mediaSrc(m: Pick<MediaRef, "id" | "widths">, target = 960): string {
  const w = m.widths.find((x) => x >= target) ?? m.widths[m.widths.length - 1] ?? 960;
  return `/media/${m.id}-${w}.webp`;
}

export function mediaSrcSet(m: Pick<MediaRef, "id" | "widths">): string {
  return m.widths.map((w) => `/media/${m.id}-${w}.webp ${w}w`).join(", ");
}
