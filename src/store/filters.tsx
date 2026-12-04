import Link from "next/link";
import type { SortKey } from "@/server/catalog/queries";
import { cn } from "@/ui/cn";

export const SORTS: { key: SortKey; label: string }[] = [
  { key: "featured", label: "Featured" },
  { key: "newest", label: "Newest" },
  { key: "price_asc", label: "Price, low to high" },
  { key: "price_desc", label: "Price, high to low" },
];

export function parseSort(v: string | undefined): SortKey {
  return SORTS.find((s) => s.key === v)?.key ?? "featured";
}

/** Plain links so filters work without JavaScript and every filtered view has its own address. */
export function FilterBar({
  base,
  params,
  sizes,
  count,
}: {
  base: string;
  params: Record<string, string | undefined>;
  sizes: string[];
  count: number;
}) {
  const href = (patch: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, ...patch })) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };
  const sort = parseSort(params.sort);
  return (
    <div className="mb-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-y border-line py-4 text-[14px]">
      <span className="text-muted">
        {count} {count === 1 ? "item" : "items"}
      </span>
      {sizes.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-muted">Size</span>
          {sizes.map((s) => (
            <Link
              key={s}
              href={href({ size: params.size === s ? undefined : s })}
              className={cn(
                "rounded-full border px-3 py-1 text-[13px] transition",
                params.size === s ? "border-ink bg-ink text-paper" : "border-line hover:border-ink",
              )}
              aria-current={params.size === s ? "true" : undefined}
            >
              {s}
            </Link>
          ))}
        </div>
      ) : null}
      <div className="ml-auto flex flex-wrap items-center gap-3">
        <span className="text-muted">Sort</span>
        {SORTS.map((s) => (
          <Link
            key={s.key}
            href={href({ sort: s.key === "featured" ? undefined : s.key })}
            className={cn("transition", sort === s.key ? "font-medium" : "text-muted hover:text-ink")}
          >
            {s.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Sizes in a sensible order across all shown products. */
export function sizesFrom(cards: { optionValues: Record<string, string[]> }[]): string[] {
  const order = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL"];
  const all = new Set<string>();
  for (const c of cards)
    for (const [name, vals] of Object.entries(c.optionValues))
      if (/size/i.test(name)) for (const v of vals) all.add(v);
  return [...all].sort((a, b) => {
    const ia = order.indexOf(a.toUpperCase());
    const ib = order.indexOf(b.toUpperCase());
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b, undefined, { numeric: true });
  });
}
