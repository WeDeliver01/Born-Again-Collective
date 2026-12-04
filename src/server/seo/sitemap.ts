import "server-only";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";

const T = schema;

export interface SitemapEntry {
  path: string;
  updatedAt: Date | null;
}

/** Public pages a search engine should know about: shop, live products and collections, published pages. */
export async function sitemapEntries(db: DbOrTx): Promise<SitemapEntry[]> {
  const [products, collections, pages] = await Promise.all([
    db
      .select({ slug: T.products.slug, updatedAt: T.products.updatedAt })
      .from(T.products)
      .where(and(eq(T.products.status, "active"), sql`${T.products.kind} <> 'addon'`)),
    db
      .select({ slug: T.collections.slug, updatedAt: T.collections.updatedAt })
      .from(T.collections)
      .where(eq(T.collections.status, "active")),
    db
      .select({ slug: T.pages.slug, kind: T.pages.kind, publishedAt: T.pages.publishedAt })
      .from(T.pages)
      .where(isNotNull(T.pages.published)),
  ]);
  const home = pages.find((p) => p.kind === "home");
  return [
    { path: "/", updatedAt: home?.publishedAt ?? null },
    { path: "/shop", updatedAt: null },
    { path: "/faq", updatedAt: null },
    { path: "/bulk", updatedAt: null },
    ...collections.map((c) => ({ path: `/collections/${c.slug}`, updatedAt: c.updatedAt })),
    ...products.map((p) => ({ path: `/products/${p.slug}`, updatedAt: p.updatedAt })),
    ...pages
      .filter((p) => p.kind !== "home")
      .map((p) => ({ path: `/pages/${p.slug}`, updatedAt: p.publishedAt })),
  ];
}
