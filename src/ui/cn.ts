import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Custom text sizes like text-[15px] are sizes, not colours, so a later text-ink does not drop them.
const merge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: [(v: string) => /^\[\d+(\.\d+)?(px|rem)\]$/.test(v)] }] } },
});

/** Join class names; later Tailwind utilities override earlier ones (a caller's w-24 beats a base w-full). */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
