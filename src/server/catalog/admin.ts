import { and, asc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import type { ProductKind } from "@/db/schema";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";
import { comboKey, optionCombinations, slugify, variantTitle } from "./slug";

export class CatalogError extends UserError {}

const T = schema;

export const productCoreSchema = z.object({
  title: z.string().trim().min(2, "Enter a title").max(120),
  slug: z.string().trim().max(80).optional(),
  kind: z.enum(["standard", "baptism", "gift_box", "addon"]),
  subtitle: z.string().trim().max(160).default(""),
  description: z.string().max(10_000).default(""),
  status: z.enum(["draft", "active", "archived"]),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  featured: z.boolean().default(false),
  seoTitle: z.string().trim().max(70).default(""),
  seoDescription: z.string().trim().max(170).default(""),
  weightGrams: z.number().int().min(1).max(50_000),
  lengthMm: z.number().int().min(1).max(2_000),
  widthMm: z.number().int().min(1).max(2_000),
  heightMm: z.number().int().min(1).max(2_000),
  sizeGuideId: z.uuid().nullable().default(null),
  sortOrder: z.number().int().default(0),
});
export type ProductCore = z.infer<typeof productCoreSchema>;

function issues(err: z.ZodError): Record<string, string> {
  return Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message]));
}

async function uniqueSlug(
  db: DbOrTx,
  base: string,
  table: "products" | "collections",
  exceptId?: string,
): Promise<string> {
  const root = slugify(base) || "item";
  for (let n = 0; n < 50; n++) {
    const candidate = n === 0 ? root : `${root}-${n + 1}`;
    const t = table === "products" ? T.products : T.collections;
    const [hit] = await db
      .select({ id: t.id })
      .from(t)
      .where(exceptId ? and(eq(t.slug, candidate), ne(t.id, exceptId)) : eq(t.slug, candidate));
    if (!hit) return candidate;
  }
  throw new CatalogError("Could not find a free web address for this item");
}

/** SKU prefix from the title: "Faith Over Fear Tee" -> "FOFT". */
function skuBase(title: string): string {
  const letters = title
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9]/g, "")[0] ?? "")
    .join("")
    .toUpperCase();
  return (letters || "ITEM").slice(0, 6);
}

async function uniqueSku(db: DbOrTx, wanted: string): Promise<string> {
  const base =
    wanted
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "SKU";
  for (let n = 0; n < 200; n++) {
    const candidate = n === 0 ? base : `${base}-${n + 1}`;
    const [hit] = await db
      .select({ id: T.variants.id })
      .from(T.variants)
      .where(eq(T.variants.sku, candidate));
    if (!hit) return candidate;
  }
  throw new CatalogError("Could not generate a unique SKU");
}

export async function createProduct(
  db: DbOrTx,
  actor: Actor,
  input: unknown,
  priceCents: number,
): Promise<string> {
  const parsed = productCoreSchema.safeParse(input);
  if (!parsed.success) throw new CatalogError("Some fields need attention", issues(parsed.error));
  if (!Number.isInteger(priceCents) || priceCents < 0)
    throw new CatalogError("Enter a price", { price: "Enter a price" });
  const p = parsed.data;
  const slug = await uniqueSlug(db, p.slug || p.title, "products");
  const [row] = await db
    .insert(T.products)
    .values({
      ...p,
      slug,
      returnable: p.kind !== "baptism",
      publishedAt: p.status === "active" ? new Date() : null,
    })
    .returning({ id: T.products.id });
  const productId = row!.id;
  await db.insert(T.variants).values({
    productId,
    sku: await uniqueSku(db, skuBase(p.title)),
    title: "Default",
    priceCents,
    stockMode: p.kind === "baptism" ? "made_to_order" : "tracked",
    leadTimeDays: p.kind === "baptism" ? 7 : 0,
  });
  await audit(db, actor, {
    action: "product.created",
    entityType: "product",
    entityId: productId,
    after: { ...p, slug },
  });
  return productId;
}

export async function updateProduct(db: DbOrTx, actor: Actor, id: string, input: unknown): Promise<void> {
  const parsed = productCoreSchema.safeParse(input);
  if (!parsed.success) throw new CatalogError("Some fields need attention", issues(parsed.error));
  const [before] = await db.select().from(T.products).where(eq(T.products.id, id));
  if (!before) throw new CatalogError("Product not found");
  const p = parsed.data;
  if (p.kind !== before.kind) throw new CatalogError("A product's type cannot change after it is created");
  if (p.status === "active") await assertSellable(db, id, p.kind);
  const slug = p.slug && p.slug !== before.slug ? await uniqueSlug(db, p.slug, "products", id) : before.slug;
  await db
    .update(T.products)
    .set({
      ...p,
      slug,
      returnable: p.kind !== "baptism",
      publishedAt: p.status === "active" ? (before.publishedAt ?? new Date()) : before.publishedAt,
      updatedAt: new Date(),
    })
    .where(eq(T.products.id, id));
  await audit(db, actor, {
    action: "product.updated",
    entityType: "product",
    entityId: id,
    before: { title: before.title, status: before.status, slug: before.slug },
    after: { title: p.title, status: p.status, slug },
  });
}

/** A product can only go live once a customer could actually buy it. */
async function assertSellable(db: DbOrTx, productId: string, kind: ProductKind): Promise<void> {
  const [v] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(T.variants)
    .where(and(eq(T.variants.productId, productId), eq(T.variants.active, true)));
  if (!v?.n)
    throw new CatalogError("Add at least one active variant before publishing", {
      status: "No active variants",
    });
  if (kind === "baptism") {
    const [q] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(T.baptismQuotes)
      .where(and(eq(T.baptismQuotes.productId, productId), eq(T.baptismQuotes.active, true)));
    if ((q?.n ?? 0) < 2) {
      throw new CatalogError("Baptism shirts need at least two quotes before publishing", {
        status: "Add quotes",
      });
    }
  }
}

const optionsSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(30),
      values: z.array(z.string().trim().min(1).max(40)).min(1).max(40),
    }),
  )
  .max(3);

/**
 * Replace a product's options and reconcile variants: combinations that still exist keep their
 * SKU, price and stock; new combinations are created at `defaultPriceCents`; combinations that
 * disappear are switched off rather than deleted, because past orders refer to them.
 */
export async function setOptions(
  db: DbOrTx,
  actor: Actor,
  productId: string,
  input: unknown,
  defaultPriceCents?: number,
): Promise<void> {
  const parsed = optionsSchema.safeParse(input);
  if (!parsed.success) throw new CatalogError("Check the option names and values", issues(parsed.error));
  const options = parsed.data.map((o) => ({ ...o, values: [...new Set(o.values)] }));
  const names = options.map((o) => o.name);
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
    throw new CatalogError("Option names must be different");
  const combos = optionCombinations(options);
  if (combos.length > 200) throw new CatalogError("That makes more than 200 variants. Use fewer values.");

  const [product] = await db.select().from(T.products).where(eq(T.products.id, productId));
  if (!product) throw new CatalogError("Product not found");
  const existing = await db
    .select()
    .from(T.variants)
    .where(eq(T.variants.productId, productId))
    .orderBy(asc(T.variants.position));
  const fallbackPrice =
    defaultPriceCents ?? existing.find((v) => v.active)?.priceCents ?? existing[0]?.priceCents ?? 0;
  const template = existing.find((v) => v.active) ?? existing[0];

  await db.delete(T.productOptions).where(eq(T.productOptions.productId, productId));
  if (options.length) {
    await db
      .insert(T.productOptions)
      .values(options.map((o, i) => ({ productId, name: o.name, values: o.values, position: i })));
  }

  const byKey = new Map(existing.map((v) => [comboKey(v.options, names), v]));
  // A product going from no options to options keeps its default variant as the first combination.
  const defaultVariant =
    existing.length === 1 && Object.keys(existing[0]!.options).length === 0 ? existing[0] : undefined;
  const kept = new Set<string>();
  for (const [i, combo] of combos.entries()) {
    const key = comboKey(combo, names);
    const match =
      byKey.get(key) ??
      (i === 0 && defaultVariant && !kept.has(defaultVariant.id) ? defaultVariant : undefined);
    if (match && !kept.has(match.id)) {
      kept.add(match.id);
      await db
        .update(T.variants)
        .set({
          options: combo,
          title: variantTitle(combo, names),
          position: i,
          active: true,
          updatedAt: new Date(),
        })
        .where(eq(T.variants.id, match.id));
      continue;
    }
    const suffix = names.map((n) => (combo[n] ?? "").replace(/\s+/g, "").slice(0, 6)).join("-");
    const sku = await uniqueSku(db, `${skuBase(product.title)}${suffix ? `-${suffix}` : ""}`);
    const [created] = await db
      .insert(T.variants)
      .values({
        productId,
        sku,
        title: variantTitle(combo, names),
        options: combo,
        priceCents: fallbackPrice,
        stockMode: template?.stockMode ?? (product.kind === "baptism" ? "made_to_order" : "tracked"),
        leadTimeDays: template?.leadTimeDays ?? 0,
        position: i,
      })
      .returning({ id: T.variants.id });
    kept.add(created!.id);
  }
  const dropped = existing.filter((v) => !kept.has(v.id)).map((v) => v.id);
  if (dropped.length) {
    await db
      .update(T.variants)
      .set({ active: false, updatedAt: new Date() })
      .where(inArray(T.variants.id, dropped));
  }
  await audit(db, actor, {
    action: "product.options_set",
    entityType: "product",
    entityId: productId,
    after: options,
  });
}

const variantUpdateSchema = z.object({
  id: z.uuid(),
  sku: z.string().trim().min(1).max(60),
  priceCents: z.number().int().min(0).max(10_000_000),
  compareAtCents: z.number().int().min(0).nullable(),
  stockMode: z.enum(["tracked", "made_to_order", "untracked"]),
  leadTimeDays: z.number().int().min(0).max(120),
  weightGrams: z.number().int().min(1).nullable(),
  lowStockThreshold: z.number().int().min(0).nullable(),
  active: z.boolean(),
});

export async function updateVariants(
  db: DbOrTx,
  actor: Actor,
  productId: string,
  rows: unknown[],
): Promise<void> {
  const parsed = z.array(variantUpdateSchema).safeParse(rows);
  if (!parsed.success) throw new CatalogError("Check the variant table", issues(parsed.error));
  const skus = parsed.data.map((r) => r.sku.toUpperCase());
  if (new Set(skus).size !== skus.length) throw new CatalogError("Each variant needs its own SKU");
  const clash = await db
    .select({ sku: T.variants.sku })
    .from(T.variants)
    .where(and(inArray(T.variants.sku, skus), ne(T.variants.productId, productId)));
  if (clash.length)
    throw new CatalogError(`SKU already used by another product: ${clash.map((c) => c.sku).join(", ")}`);
  for (const r of parsed.data) {
    if (r.compareAtCents !== null && r.compareAtCents <= r.priceCents) {
      throw new CatalogError(`${r.sku}: the "was" price must be higher than the price`);
    }
    await db
      .update(T.variants)
      .set({ ...r, sku: r.sku.toUpperCase(), updatedAt: new Date() })
      .where(and(eq(T.variants.id, r.id), eq(T.variants.productId, productId)));
  }
  await audit(db, actor, {
    action: "product.variants_updated",
    entityType: "product",
    entityId: productId,
    after: parsed.data,
  });
}

/**
 * Change stock on hand and record why. Locks the variant row so a sale and an adjustment at the
 * same moment cannot both read the old number.
 */
export async function adjustStock(
  db: DbOrTx,
  actor: Actor,
  input: {
    variantId: string;
    mode: "add" | "set";
    quantity: number;
    reason: "received" | "adjusted" | "correction";
    note?: string;
  },
): Promise<number> {
  if (!Number.isInteger(input.quantity)) throw new CatalogError("Enter a whole number");
  const [v] = await db.execute<{ on_hand: number; reserved: number; sku: string }>(
    sql`SELECT on_hand, reserved, sku FROM variants WHERE id = ${input.variantId} FOR UPDATE`,
  );
  if (!v) throw new CatalogError("Variant not found");
  const next = input.mode === "set" ? input.quantity : v.on_hand + input.quantity;
  if (next < 0) throw new CatalogError("Stock cannot go below zero");
  const delta = next - v.on_hand;
  if (delta === 0) return next;
  await db
    .update(T.variants)
    .set({ onHand: next, updatedAt: new Date() })
    .where(eq(T.variants.id, input.variantId));
  await db.insert(T.inventoryMovements).values({
    variantId: input.variantId,
    delta,
    reason: input.reason,
    onHandAfter: next,
    note: input.note?.slice(0, 300) ?? "",
    actorEmail: actor.email,
  });
  await audit(db, actor, {
    action: "inventory.adjusted",
    entityType: "variant",
    entityId: input.variantId,
    before: { onHand: v.on_hand },
    after: { onHand: next, reason: input.reason, note: input.note ?? "" },
  });
  return next;
}

export async function setPriceBreaks(
  db: DbOrTx,
  actor: Actor,
  productId: string,
  rows: { minQty: number; unitPriceCents: number }[],
) {
  const parsed = z
    .array(
      z.object({ minQty: z.number().int().min(2).max(100_000), unitPriceCents: z.number().int().min(0) }),
    )
    .max(10)
    .safeParse(rows);
  if (!parsed.success) throw new CatalogError("Quantities start at 2 and prices must be amounts");
  const sorted = [...parsed.data].sort((a, b) => a.minQty - b.minQty);
  if (new Set(sorted.map((r) => r.minQty)).size !== sorted.length)
    throw new CatalogError("Each quantity can only appear once");
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.unitPriceCents >= sorted[i - 1]!.unitPriceCents) {
      throw new CatalogError("Larger quantities should have lower prices");
    }
  }
  await db.delete(T.priceBreaks).where(eq(T.priceBreaks.productId, productId));
  if (sorted.length) await db.insert(T.priceBreaks).values(sorted.map((r) => ({ productId, ...r })));
  await audit(db, actor, {
    action: "product.price_breaks_set",
    entityType: "product",
    entityId: productId,
    after: sorted,
  });
}

export async function setBaptismQuotes(
  db: DbOrTx,
  actor: Actor,
  productId: string,
  quotes: { id?: string; text: string; active: boolean }[],
) {
  const clean = quotes.map((q) => ({ ...q, text: q.text.trim() })).filter((q) => q.text);
  if (clean.some((q) => q.text.length > 160))
    throw new CatalogError("Quotes must be 160 characters or fewer");
  const existing = await db.select().from(T.baptismQuotes).where(eq(T.baptismQuotes.productId, productId));
  const keepIds = clean
    .map((q) => q.id)
    .filter((x): x is string => Boolean(x && existing.some((e) => e.id === x)));
  // Quotes are referenced by text on orders, so removing one here never changes a past order.
  await db
    .delete(T.baptismQuotes)
    .where(
      keepIds.length
        ? and(eq(T.baptismQuotes.productId, productId), notInArray(T.baptismQuotes.id, keepIds))
        : eq(T.baptismQuotes.productId, productId),
    );
  for (const [i, q] of clean.entries()) {
    if (q.id && keepIds.includes(q.id)) {
      await db
        .update(T.baptismQuotes)
        .set({ text: q.text, active: q.active, position: i })
        .where(eq(T.baptismQuotes.id, q.id));
    } else {
      await db.insert(T.baptismQuotes).values({ productId, text: q.text, active: q.active, position: i });
    }
  }
  await audit(db, actor, {
    action: "product.quotes_set",
    entityType: "product",
    entityId: productId,
    after: clean.map((q) => q.text),
  });
}

export async function setGiftBox(
  db: DbOrTx,
  actor: Actor,
  productId: string,
  items: { label: string; quantity: number }[],
  addons: { addonProductId: string; maxQuantity: number }[],
) {
  const cleanItems = items
    .filter((i) => i.label.trim())
    .map((i, n) => ({
      productId,
      label: i.label.trim().slice(0, 120),
      quantity: Math.max(1, Math.min(99, i.quantity)),
      position: n,
    }));
  await db.delete(T.giftBoxItems).where(eq(T.giftBoxItems.productId, productId));
  if (cleanItems.length) await db.insert(T.giftBoxItems).values(cleanItems);
  const ids = [...new Set(addons.map((a) => a.addonProductId))];
  if (ids.length) {
    const found = await db
      .select({ id: T.products.id })
      .from(T.products)
      .where(and(inArray(T.products.id, ids), eq(T.products.kind, "addon")));
    if (found.length !== ids.length) throw new CatalogError("Add-ons must be products of type Add-on");
  }
  await db.delete(T.productAddons).where(eq(T.productAddons.productId, productId));
  if (ids.length) {
    await db.insert(T.productAddons).values(
      ids.map((id, n) => ({
        productId,
        addonProductId: id,
        maxQuantity: Math.max(1, Math.min(20, addons.find((a) => a.addonProductId === id)!.maxQuantity)),
        position: n,
      })),
    );
  }
  await audit(db, actor, {
    action: "product.gift_box_set",
    entityType: "product",
    entityId: productId,
    after: { items: cleanItems.map((i) => i.label), addons: ids },
  });
}

export async function addProductImage(db: DbOrTx, productId: string, mediaId: string, alt: string) {
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`coalesce(max(position) + 1, 0)::int` })
    .from(T.productImages)
    .where(eq(T.productImages.productId, productId));
  await db.insert(T.productImages).values({ productId, mediaId, alt, position: n });
}

export async function updateProductImages(
  db: DbOrTx,
  productId: string,
  rows: { id: string; alt: string; optionValue: string | null; position: number; remove: boolean }[],
) {
  for (const r of rows) {
    if (r.remove)
      await db
        .delete(T.productImages)
        .where(and(eq(T.productImages.id, r.id), eq(T.productImages.productId, productId)));
    else
      await db
        .update(T.productImages)
        .set({ alt: r.alt.slice(0, 200), optionValue: r.optionValue || null, position: r.position })
        .where(and(eq(T.productImages.id, r.id), eq(T.productImages.productId, productId)));
  }
}

export async function setProductCollections(db: DbOrTx, productId: string, collectionIds: string[]) {
  await db.delete(T.collectionProducts).where(eq(T.collectionProducts.productId, productId));
  if (collectionIds.length) {
    await db
      .insert(T.collectionProducts)
      .values(collectionIds.map((collectionId) => ({ collectionId, productId, position: 0 })));
  }
}

export const collectionSchema = z.object({
  title: z.string().trim().min(2).max(80),
  slug: z.string().trim().max(80).optional(),
  description: z.string().max(2_000).default(""),
  kind: z.enum(["manual", "rule"]),
  rule: z.object({ kinds: z.array(z.string()).optional(), tags: z.array(z.string()).optional() }).default({}),
  status: z.enum(["draft", "active"]),
  sortOrder: z.number().int().default(0),
  seoTitle: z.string().max(70).default(""),
  seoDescription: z.string().max(170).default(""),
  mediaId: z.uuid().nullable().default(null),
});

export async function saveCollection(
  db: DbOrTx,
  actor: Actor,
  id: string | null,
  input: unknown,
  productIds?: string[],
): Promise<string> {
  const parsed = collectionSchema.safeParse(input);
  if (!parsed.success) throw new CatalogError("Some fields need attention", issues(parsed.error));
  const c = parsed.data;
  let collectionId = id;
  if (!collectionId) {
    const slug = await uniqueSlug(db, c.slug || c.title, "collections");
    const [row] = await db
      .insert(T.collections)
      .values({ ...c, slug })
      .returning({ id: T.collections.id });
    collectionId = row!.id;
  } else {
    const [before] = await db.select().from(T.collections).where(eq(T.collections.id, collectionId));
    if (!before) throw new CatalogError("Collection not found");
    const slug =
      c.slug && c.slug !== before.slug
        ? await uniqueSlug(db, c.slug, "collections", collectionId)
        : before.slug;
    await db
      .update(T.collections)
      .set({ ...c, slug, updatedAt: new Date() })
      .where(eq(T.collections.id, collectionId));
  }
  if (productIds && c.kind === "manual") {
    await db.delete(T.collectionProducts).where(eq(T.collectionProducts.collectionId, collectionId));
    if (productIds.length) {
      await db.insert(T.collectionProducts).values(
        [...new Set(productIds)].map((productId, position) => ({
          collectionId: collectionId!,
          productId,
          position,
        })),
      );
    }
  }
  await audit(db, actor, {
    action: id ? "collection.updated" : "collection.created",
    entityType: "collection",
    entityId: collectionId,
    after: c,
  });
  return collectionId;
}

/** Size guides are small tables: a header row and up to 12 rows, shown on product pages. */
export async function saveSizeGuide(
  db: DbOrTx,
  actor: Actor,
  id: string | null,
  input: { name: string; columns: string[]; rows: string[][]; notes: string },
): Promise<string> {
  const name = input.name.trim();
  if (name.length < 2) throw new CatalogError("Give the guide a name", { name: "Required" });
  const columns = input.columns
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 8);
  if (columns.length < 2)
    throw new CatalogError("Add at least two column headings", { columns: "At least two" });
  const rows = input.rows
    .map((r) => columns.map((_, i) => (r[i] ?? "").trim().slice(0, 40)))
    .filter((r) => r.some(Boolean))
    .slice(0, 12);
  if (!rows.length) throw new CatalogError("Add at least one row");
  const values = { name, columns, rows, notes: input.notes.slice(0, 500), updatedAt: new Date() };
  let guideId = id;
  if (guideId) {
    const res = await db
      .update(T.sizeGuides)
      .set(values)
      .where(eq(T.sizeGuides.id, guideId))
      .returning({ id: T.sizeGuides.id });
    if (!res.length) throw new CatalogError("Size guide not found");
  } else {
    const [row] = await db.insert(T.sizeGuides).values(values).returning({ id: T.sizeGuides.id });
    guideId = row!.id;
  }
  await audit(db, actor, {
    action: id ? "size_guide.updated" : "size_guide.created",
    entityType: "size_guide",
    entityId: guideId,
    after: values,
  });
  return guideId;
}

export async function deleteSizeGuide(db: DbOrTx, actor: Actor, id: string) {
  await db.delete(T.sizeGuides).where(eq(T.sizeGuides.id, id));
  await audit(db, actor, { action: "size_guide.deleted", entityType: "size_guide", entityId: id });
}
