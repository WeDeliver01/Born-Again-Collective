import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import { availableQuantity, stockMessage } from "@/server/catalog/pricing";
import { getProductBySlug, listProducts } from "@/server/catalog/queries";
import { isInWishlist } from "@/server/customers/service";
import { getCustomer } from "@/server/customers/session";
import { productReviews } from "@/server/reviews/service";
import { getSetting } from "@/server/settings/service";
import { WishlistButton } from "@/store/account/wishlist-button";
import { ProductGrid } from "@/store/product-card";
import { PurchasePanel } from "@/store/purchase-panel";
import { ReviewsSection } from "@/store/reviews-section";
import { Track } from "@/store/track";
import { mediaSrc } from "@/ui/media";

function JsonLd({ data }: { data: unknown }) {
  const __html = JSON.stringify(data).replace(/</g, "\\u003c");
  // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD with "<" escaped, from our own data
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html }} />;
}

type Props = { params: Promise<{ slug: string }> };

const load = cache((slug: string) => getProductBySlug(getDb(), slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await load((await params).slug);
  if (!d) return {};
  const img = d.images[0]?.media;
  return {
    title: d.product.seoTitle || d.product.title,
    description: d.product.seoDescription || d.product.subtitle || d.product.description.slice(0, 160),
    openGraph: { type: "website", images: img ? [mediaSrc(img, 1280)] : undefined },
  };
}

export default async function ProductPage({ params }: Props) {
  const d = await load((await params).slug);
  if (!d || d.product.kind === "addon") notFound();
  const db = getDb();
  const [inv, limits, gift, profile, customer, reviews] = await Promise.all([
    getSetting(db, "inventory.defaults"),
    getSetting(db, "orders.limits"),
    getSetting(db, "gifting.message"),
    getSetting(db, "store.profile"),
    getCustomer(),
    productReviews(getDb(), d.product.id),
  ]);
  const p = d.product;
  const related = (await listProducts(db, { kinds: [p.kind], limit: 5 }))
    .filter((x) => x.id !== p.id)
    .slice(0, 4);
  const prices = d.variants.map((v) => v.priceCents);
  const anyInStock = d.variants.some((v) => availableQuantity(v) > 0);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.title,
    description: p.description.slice(0, 500),
    image: d.images.slice(0, 3).map((i) => mediaSrc(i.media, 1280)),
    brand: { "@type": "Brand", name: profile.name },
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "ZAR",
      lowPrice: (Math.min(...prices) / 100).toFixed(2),
      highPrice: (Math.max(...prices) / 100).toFixed(2),
      availability: anyInStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    },
    ...(reviews.count
      ? {
          aggregateRating: {
            "@type": "AggregateRating",
            ratingValue: reviews.average.toFixed(1),
            reviewCount: reviews.count,
          },
        }
      : {}),
  };

  return (
    <div className="mx-auto max-w-7xl px-5 pt-10 sm:px-8 sm:pt-14">
      <JsonLd data={jsonLd} />
      <Track type="product_view" productId={p.id} />
      <PurchasePanel
        productId={p.id}
        kind={p.kind}
        title={p.title}
        subtitle={p.subtitle}
        options={d.options.map((o) => ({ name: o.name, values: o.values }))}
        variants={d.variants.map((v) => {
          const a = availableQuantity(v);
          return {
            id: v.id,
            title: v.title,
            options: v.options,
            priceCents: v.priceCents,
            compareAtCents: v.compareAtCents,
            stock: stockMessage(v, v.lowStockThreshold ?? inv.lowStockThreshold),
            available: Number.isFinite(a) ? a : null,
          };
        })}
        images={d.images}
        priceBreaks={d.priceBreaks}
        quotes={d.quotes}
        addons={d.addons.flatMap((a) =>
          a.variants.map((v) => ({
            variantId: v.id,
            title: v.title === "Default" ? a.product.title : `${a.product.title}, ${v.title}`,
            priceCents: v.priceCents,
            maxQuantity: a.maxQuantity,
            image: a.image,
          })),
        )}
        boxItems={d.boxItems.map((b) => ({ label: b.label, quantity: b.quantity }))}
        giftMessageMax={gift.maxLength}
        maxQuantity={limits.maxQuantityPerLine}
        hasSizeGuide={Boolean(d.sizeGuide)}
        wishlist={
          <WishlistButton
            productId={p.id}
            saved={customer ? await isInWishlist(db, customer.id, p.id) : false}
            backTo={`/products/${p.slug}`}
          />
        }
      />

      <div className="mt-20 grid grid-cols-1 gap-12 border-t border-line pt-14 lg:grid-cols-2">
        {p.description ? (
          <section>
            <h2 className="mb-5 font-display text-2xl font-medium">Details</h2>
            <div className="space-y-4 text-[15px] leading-relaxed text-ink-soft">
              {p.description.split(/\n{2,}/).map((para, i) => (
                <p key={i} className="whitespace-pre-line">
                  {para}
                </p>
              ))}
            </div>
          </section>
        ) : null}
        {d.sizeGuide ? (
          <section id="size-guide" className="scroll-mt-24">
            <h2 className="mb-5 font-display text-2xl font-medium">Size guide</h2>
            <div className="overflow-x-auto rounded-[var(--radius-md)] border border-line">
              <table className="w-full text-left text-[14px]">
                <thead className="bg-mist">
                  <tr>
                    {d.sizeGuide.columns.map((c) => (
                      <th key={c} className="px-4 py-2.5 font-medium">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.sizeGuide.rows.map((r) => (
                    <tr key={r.join("|")}>
                      {r.map((cell, i) => (
                        <td key={i} className="px-4 py-2.5">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.sizeGuide.notes ? <p className="mt-3 text-[13px] text-muted">{d.sizeGuide.notes}</p> : null}
          </section>
        ) : null}
      </div>

      <ReviewsSection data={reviews} />

      {related.length ? (
        <section className="mt-24">
          <h2 className="mb-8 font-display text-3xl font-medium">You may also like</h2>
          <ProductGrid products={related} />
        </section>
      ) : null}
    </div>
  );
}
