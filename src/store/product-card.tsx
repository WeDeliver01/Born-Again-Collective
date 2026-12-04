import type { ProductCard as Card } from "@/server/catalog/queries";
import { FastLink } from "@/ui/fast-link";
import { mediaSrc, mediaSrcSet } from "@/ui/media";
import { Price } from "./price";

const SIZES = "(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw";

export function ProductCard({ p, priority }: { p: Card; priority?: boolean }) {
  return (
    <FastLink href={`/products/${p.slug}`} className="group block">
      <div className="relative aspect-[4/5] overflow-hidden rounded-[var(--radius-md)] bg-mist">
        {p.image ? (
          <>
            {/* biome-ignore lint/performance/noImgElement: served pre-sized from /media */}
            <img
              src={mediaSrc(p.image, 640)}
              srcSet={mediaSrcSet(p.image)}
              sizes={SIZES}
              alt={p.image.alt ?? p.title}
              loading={priority ? "eager" : "lazy"}
              className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
            />
            {p.hoverImage ? (
              // biome-ignore lint/performance/noImgElement: served pre-sized from /media
              <img
                src={mediaSrc(p.hoverImage, 640)}
                srcSet={mediaSrcSet(p.hoverImage)}
                sizes={SIZES}
                alt=""
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover opacity-0 transition duration-500 group-hover:opacity-100"
              />
            ) : null}
          </>
        ) : (
          <div className="flex h-full items-center justify-center font-display text-2xl text-muted italic">
            {p.title}
          </div>
        )}
        {p.soldOut ? (
          <span className="absolute top-3 left-3 rounded-full bg-paper/95 px-3 py-1 text-[12px] font-medium">
            Sold out
          </span>
        ) : p.compareAtCents && p.compareAtCents > p.minPriceCents ? (
          <span className="absolute top-3 left-3 rounded-full bg-ink px-3 py-1 text-[12px] font-medium text-paper">
            Sale
          </span>
        ) : null}
      </div>
      <div className="mt-4 space-y-1">
        <h3 className="text-[15px] font-medium">{p.title}</h3>
        {p.subtitle ? <p className="text-[13px] text-muted">{p.subtitle}</p> : null}
        <Price
          cents={p.minPriceCents}
          compareAt={p.compareAtCents}
          from={p.maxPriceCents > p.minPriceCents}
          className="block text-[14px]"
        />
      </div>
    </FastLink>
  );
}

export function ProductGrid({ products }: { products: Card[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4">
      {products.map((p, i) => (
        <ProductCard key={p.id} p={p} priority={i < 4} />
      ))}
    </div>
  );
}
