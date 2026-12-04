import { and, asc, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { CATALOG_TABLES, viaCache } from "@/server/cache";
import type { MediaRef } from "@/ui/media";

const T = schema;

export interface ProductCard {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  kind: string;
  minPriceCents: number;
  maxPriceCents: number;
  compareAtCents: number | null;
  image: MediaRef | null;
  hoverImage: MediaRef | null;
  soldOut: boolean;
  tags: string[];
  optionValues: Record<string, string[]>;
}

export type SortKey = "featured" | "newest" | "price_asc" | "price_desc";

export interface ListFilter {
  kinds?: string[];
  tags?: string[];
  productIds?: string[];
  q?: string;
  /** Keep products offered in this size (any option whose name contains "size"). */
  size?: string;
  sort?: SortKey;
  limit?: number;
  includeAddons?: boolean;
}

/** Loader behind listProducts: one query for products, one for their variants and images. */
async function loadProducts(db: DbOrTx, f: ListFilter = {}): Promise<ProductCard[]> {
  const where: SQL[] = [eq(T.products.status, "active")];
  if (f.kinds?.length)
    where.push(inArray(T.products.kind, f.kinds as ("standard" | "baptism" | "gift_box" | "addon")[]));
  else if (!f.includeAddons) where.push(sql`${T.products.kind} <> 'addon'`);
  if (f.tags?.length) where.push(sql`${T.products.tags} && ${sql.param(f.tags)}::text[]`);
  if (f.productIds) {
    if (!f.productIds.length) return [];
    where.push(inArray(T.products.id, f.productIds));
  }
  if (f.q?.trim()) {
    const q = `%${f.q.trim().replace(/[%_]/g, "")}%`;
    where.push(
      or(
        ilike(T.products.title, q),
        ilike(T.products.subtitle, q),
        ilike(T.products.description, q),
        sql`array_to_string(${T.products.tags}, ' ') ILIKE ${q}`,
      )!,
    );
  }
  const rows = await db
    .select()
    .from(T.products)
    .where(and(...where))
    .orderBy(
      ...(f.sort === "newest"
        ? [desc(T.products.publishedAt), desc(T.products.createdAt)]
        : [desc(T.products.featured), asc(T.products.sortOrder), desc(T.products.publishedAt)]),
    )
    .limit(f.limit ?? 200);
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [vars, imgs] = await Promise.all([
    db
      .select()
      .from(T.variants)
      .where(and(inArray(T.variants.productId, ids), eq(T.variants.active, true))),
    db
      .select({
        productId: T.productImages.productId,
        position: T.productImages.position,
        alt: T.productImages.alt,
        media: T.media,
      })
      .from(T.productImages)
      .innerJoin(T.media, eq(T.media.id, T.productImages.mediaId))
      .where(inArray(T.productImages.productId, ids))
      .orderBy(asc(T.productImages.position)),
  ]);
  let cards: ProductCard[] = rows.map((p) => {
    const vs = vars.filter((v) => v.productId === p.id);
    const prices = vs.map((v) => v.priceCents);
    const im = imgs.filter((i) => i.productId === p.id);
    const optionValues: Record<string, string[]> = {};
    for (const v of vs) {
      for (const [k, val] of Object.entries(v.options)) {
        optionValues[k] ??= [];
        if (!optionValues[k].includes(val)) optionValues[k].push(val);
      }
    }
    const toRef = (i: (typeof im)[number] | undefined): MediaRef | null =>
      i
        ? {
            id: i.media.id,
            widths: i.media.widths,
            width: i.media.width,
            height: i.media.height,
            alt: i.alt || p.title,
          }
        : null;
    return {
      id: p.id,
      slug: p.slug,
      title: p.title,
      subtitle: p.subtitle,
      kind: p.kind,
      minPriceCents: prices.length ? Math.min(...prices) : 0,
      maxPriceCents: prices.length ? Math.max(...prices) : 0,
      compareAtCents: vs.map((v) => v.compareAtCents).find((c) => c !== null) ?? null,
      image: toRef(im[0]),
      hoverImage: toRef(im[1]),
      soldOut: vs.length === 0 || vs.every((v) => v.stockMode === "tracked" && v.onHand - v.reserved <= 0),
      tags: p.tags,
      optionValues,
    };
  });
  cards = cards.filter((c) => c.minPriceCents > 0 || c.kind === "addon");
  if (f.size) {
    const size = f.size;
    cards = cards.filter((c) =>
      Object.entries(c.optionValues).some(([n, vals]) => /size/i.test(n) && vals.includes(size)),
    );
  }
  switch (f.sort) {
    case "price_asc":
      cards.sort((a, b) => a.minPriceCents - b.minPriceCents);
      break;
    case "price_desc":
      cards.sort((a, b) => b.minPriceCents - a.minPriceCents);
      break;
  }
  return cards;
}

async function loadCollections(db: DbOrTx) {
  const rows = await db
    .select({ c: T.collections, media: T.media })
    .from(T.collections)
    .leftJoin(T.media, eq(T.media.id, T.collections.mediaId))
    .where(eq(T.collections.status, "active"))
    .orderBy(asc(T.collections.sortOrder), asc(T.collections.title));
  return rows.map(({ c, media }) => ({
    ...c,
    image: media
      ? ({
          id: media.id,
          widths: media.widths,
          width: media.width,
          height: media.height,
          alt: c.title,
        } satisfies MediaRef)
      : null,
  }));
}

async function loadCollectionBySlug(db: DbOrTx, slug: string) {
  const [row] = await db
    .select({ c: T.collections, media: T.media })
    .from(T.collections)
    .leftJoin(T.media, eq(T.media.id, T.collections.mediaId))
    .where(and(eq(T.collections.slug, slug), eq(T.collections.status, "active")));
  if (!row) return null;
  return {
    ...row.c,
    image: row.media
      ? ({
          id: row.media.id,
          widths: row.media.widths,
          width: row.media.width,
          height: row.media.height,
        } satisfies MediaRef)
      : null,
  };
}

/** Loader behind collectionFilter. */
async function loadCollectionFilter(
  db: DbOrTx,
  c: { id: string; kind: string; rule: { kinds?: string[]; tags?: string[] } },
): Promise<ListFilter> {
  if (c.kind === "rule") return { kinds: c.rule.kinds, tags: c.rule.tags };
  const rows = await db
    .select({ productId: T.collectionProducts.productId })
    .from(T.collectionProducts)
    .where(eq(T.collectionProducts.collectionId, c.id))
    .orderBy(asc(T.collectionProducts.position));
  return { productIds: rows.map((r) => r.productId), includeAddons: true };
}

async function loadProductBySlug(db: DbOrTx, slug: string, opts: { includeDraft?: boolean } = {}) {
  const [p] = await db
    .select()
    .from(T.products)
    .where(
      opts.includeDraft
        ? eq(T.products.slug, slug)
        : and(eq(T.products.slug, slug), eq(T.products.status, "active")),
    );
  if (!p) return null;
  return loadProductDetail(db, p);
}

export async function loadProductDetail(db: DbOrTx, p: typeof T.products.$inferSelect) {
  const [options, vs, imgs, breaks, quotes, boxItems, addonLinks, guide] = await Promise.all([
    db
      .select()
      .from(T.productOptions)
      .where(eq(T.productOptions.productId, p.id))
      .orderBy(asc(T.productOptions.position)),
    db
      .select()
      .from(T.variants)
      .where(and(eq(T.variants.productId, p.id), eq(T.variants.active, true)))
      .orderBy(asc(T.variants.position)),
    db
      .select({
        id: T.productImages.id,
        alt: T.productImages.alt,
        optionValue: T.productImages.optionValue,
        media: T.media,
      })
      .from(T.productImages)
      .innerJoin(T.media, eq(T.media.id, T.productImages.mediaId))
      .where(eq(T.productImages.productId, p.id))
      .orderBy(asc(T.productImages.position)),
    db
      .select()
      .from(T.priceBreaks)
      .where(eq(T.priceBreaks.productId, p.id))
      .orderBy(asc(T.priceBreaks.minQty)),
    db
      .select()
      .from(T.baptismQuotes)
      .where(and(eq(T.baptismQuotes.productId, p.id), eq(T.baptismQuotes.active, true)))
      .orderBy(asc(T.baptismQuotes.position)),
    db
      .select()
      .from(T.giftBoxItems)
      .where(eq(T.giftBoxItems.productId, p.id))
      .orderBy(asc(T.giftBoxItems.position)),
    db
      .select()
      .from(T.productAddons)
      .where(eq(T.productAddons.productId, p.id))
      .orderBy(asc(T.productAddons.position)),
    p.sizeGuideId
      ? db.select().from(T.sizeGuides).where(eq(T.sizeGuides.id, p.sizeGuideId))
      : Promise.resolve([]),
  ]);
  let addons: {
    product: typeof T.products.$inferSelect;
    variants: (typeof T.variants.$inferSelect)[];
    image: MediaRef | null;
    maxQuantity: number;
  }[] = [];
  if (addonLinks.length) {
    const ids = addonLinks.map((a) => a.addonProductId);
    const [aps, avs, aimgs] = await Promise.all([
      db
        .select()
        .from(T.products)
        .where(and(inArray(T.products.id, ids), eq(T.products.status, "active"))),
      db
        .select()
        .from(T.variants)
        .where(and(inArray(T.variants.productId, ids), eq(T.variants.active, true)))
        .orderBy(asc(T.variants.position)),
      db
        .select({ productId: T.productImages.productId, media: T.media })
        .from(T.productImages)
        .innerJoin(T.media, eq(T.media.id, T.productImages.mediaId))
        .where(inArray(T.productImages.productId, ids))
        .orderBy(asc(T.productImages.position)),
    ]);
    addons = addonLinks
      .map((link) => {
        const product = aps.find((a) => a.id === link.addonProductId);
        if (!product) return null;
        const im = aimgs.find((i) => i.productId === product.id)?.media;
        return {
          product,
          variants: avs.filter((v) => v.productId === product.id),
          image: im
            ? { id: im.id, widths: im.widths, width: im.width, height: im.height, alt: product.title }
            : null,
          maxQuantity: link.maxQuantity,
        };
      })
      .filter((a): a is NonNullable<typeof a> => a !== null && a.variants.length > 0);
  }
  return {
    product: p,
    options,
    variants: vs,
    images: imgs.map((i) => ({
      id: i.id,
      optionValue: i.optionValue,
      media: {
        id: i.media.id,
        widths: i.media.widths,
        width: i.media.width,
        height: i.media.height,
        alt: i.alt || p.title,
      } satisfies MediaRef,
    })),
    priceBreaks: breaks.map((b) => ({ minQty: b.minQty, unitPriceCents: b.unitPriceCents })),
    quotes: quotes.map((q) => ({ id: q.id, text: q.text })),
    boxItems,
    addons,
    sizeGuide: guide[0] ?? null,
  };
}

export type ProductDetail = NonNullable<Awaited<ReturnType<typeof loadProductDetail>>>;

/** Products a customer may see, as cards. Cached unless it is a search. */
export async function listProducts(db: DbOrTx, f: ListFilter = {}): Promise<ProductCard[]> {
  if (f.q?.trim()) return loadProducts(db, f);
  return viaCache(db, `catalog:list:${JSON.stringify(f)}`, CATALOG_TABLES, 60_000, () => loadProducts(db, f));
}

export function listCollections(db: DbOrTx) {
  return viaCache(db, "catalog:collections", CATALOG_TABLES, 60_000, () => loadCollections(db));
}

export function getCollectionBySlug(db: DbOrTx, slug: string) {
  return viaCache(db, `catalog:collection:${slug}`, CATALOG_TABLES, 60_000, () =>
    loadCollectionBySlug(db, slug),
  );
}

/** The filter that selects a collection's products. Manual collections keep their order. */
export function collectionFilter(
  db: DbOrTx,
  c: { id: string; kind: string; rule: { kinds?: string[]; tags?: string[] } },
): Promise<ListFilter> {
  return viaCache(
    db,
    `catalog:collection-filter:${c.id}:${JSON.stringify(c.rule)}:${c.kind}`,
    CATALOG_TABLES,
    60_000,
    () => loadCollectionFilter(db, c),
  );
}

export function getProductBySlug(db: DbOrTx, slug: string, opts: { includeDraft?: boolean } = {}) {
  if (opts.includeDraft) return loadProductBySlug(db, slug, opts);
  return viaCache(db, `catalog:product:${slug}`, CATALOG_TABLES, 60_000, () =>
    loadProductBySlug(db, slug, opts),
  );
}
