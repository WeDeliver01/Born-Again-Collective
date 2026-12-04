import type { Metadata } from "next";
import Link from "next/link";
import type { PageSection } from "@/content/sections";
import { getDb } from "@/db/client";
import { listProducts } from "@/server/catalog/queries";
import { publishedHome } from "@/server/content/pages";
import { getStoreChrome } from "@/store/chrome";
import { ProductGrid } from "@/store/product-card";
import { Sections } from "@/store/sections/render";
import { buttonClass } from "@/ui/button";
import { mediaSrc, mediaSrcSet } from "@/ui/media";

export async function generateMetadata(): Promise<Metadata> {
  const page = await publishedHome(getDb());
  if (!page) return {};
  return {
    ...(page.seoTitle ? { title: { absolute: page.seoTitle } } : {}),
    ...(page.seoDescription ? { description: page.seoDescription } : {}),
  };
}

/** The home page from Design, Pages once published. Until then, this built-in layout. */
export default async function Home() {
  const db = getDb();
  const page = await publishedHome(db);
  if (page?.published) return <Sections sections={page.published as PageSection[]} />;
  const [{ profile, collections }, featured] = await Promise.all([
    getStoreChrome(),
    listProducts(db, { sort: "featured", limit: 8 }),
  ]);
  return (
    <>
      <section className="mx-auto flex max-w-7xl flex-col items-center px-5 pt-24 pb-20 text-center sm:px-8 sm:pt-32">
        <p className="text-[12px] font-medium tracking-[0.24em] text-gold-deep uppercase">{profile.name}</p>
        <h1 className="mt-6 font-display text-5xl leading-[1.02] font-medium tracking-[-0.01em] sm:text-7xl lg:text-8xl">
          Made new.
          <br />
          <span className="italic">Worn with purpose.</span>
        </h1>
        <p className="mt-8 max-w-xl text-lg text-muted">
          {profile.tagline ||
            "Christian apparel, personalised baptism shirts and gift boxes, made with care."}
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href="/shop" className={buttonClass("primary", "lg")}>
            Shop the collection
          </Link>
          {collections[0] ? (
            <Link href={`/collections/${collections[0].slug}`} className={buttonClass("secondary", "lg")}>
              {collections[0].title}
            </Link>
          ) : null}
        </div>
      </section>

      {featured.length ? (
        <section className="mx-auto max-w-7xl px-5 sm:px-8">
          <div className="mb-8 flex items-end justify-between">
            <h2 className="font-display text-3xl font-medium sm:text-4xl">Featured</h2>
            <Link href="/shop" className="text-[14px] text-ink-soft hover:text-ink">
              View all
            </Link>
          </div>
          <ProductGrid products={featured} />
        </section>
      ) : null}

      {collections.length ? (
        <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
          <h2 className="mb-8 font-display text-3xl font-medium sm:text-4xl">Collections</h2>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {collections.slice(0, 6).map((c) => (
              <Link
                key={c.id}
                href={`/collections/${c.slug}`}
                className="group relative block aspect-[4/3] overflow-hidden rounded-[var(--radius-lg)] bg-ink"
              >
                {c.image ? (
                  // biome-ignore lint/performance/noImgElement: served pre-sized from /media
                  <img
                    src={mediaSrc(c.image, 960)}
                    srcSet={mediaSrcSet(c.image)}
                    sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover opacity-80 transition duration-700 group-hover:scale-[1.03]"
                  />
                ) : null}
                <div className="absolute inset-0 flex flex-col justify-end bg-ink/35 p-6">
                  <span className="font-display text-2xl text-paper">{c.title}</span>
                  <span className="mt-1 text-[13px] text-gold">Shop now</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <section className="mx-auto mt-28 max-w-7xl px-5 sm:px-8">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-line bg-line sm:grid-cols-3">
          {[
            ["Personalised baptism shirts", "Choose a verse, add your date. Printed for you."],
            ["Gift boxes", "Ready to give, with a handwritten-style message card."],
            ["Church and group orders", "Lower prices from 10 shirts. Ask for a quote."],
          ].map(([t, d]) => (
            <div key={t} className="bg-paper p-8">
              <div className="mb-5 h-px w-10 bg-gold" aria-hidden />
              <h3 className="text-[16px] font-medium">{t}</h3>
              <p className="mt-2 text-[14px] text-muted">{d}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
