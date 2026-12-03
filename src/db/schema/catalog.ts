import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

export const PRODUCT_KINDS = ["standard", "baptism", "gift_box", "addon"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
export const STOCK_MODES = ["tracked", "made_to_order", "untracked"] as const;
export type StockMode = (typeof STOCK_MODES)[number];

/** Uploaded images. Files live on the server's media volume as `<id>-<width>.webp`. */
export const media = pgTable("media", {
  id: id(),
  alt: text("alt").notNull().default(""),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  widths: integer("widths").array().notNull(),
  bytes: integer("bytes").notNull(),
  originalName: text("original_name"),
  createdAt: createdAt(),
}).enableRLS();

export const sizeGuides = pgTable("size_guides", {
  id: id(),
  name: text("name").notNull(),
  columns: jsonb("columns").$type<string[]>().notNull(),
  rows: jsonb("rows").$type<string[][]>().notNull(),
  notes: text("notes").notNull().default(""),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

export const products = pgTable(
  "products",
  {
    id: id(),
    kind: text("kind", { enum: PRODUCT_KINDS }).notNull(),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    subtitle: text("subtitle").notNull().default(""),
    description: text("description").notNull().default(""),
    status: text("status", { enum: ["draft", "active", "archived"] })
      .notNull()
      .default("draft"),
    /** Customised items are not returnable unless faulty. */
    returnable: boolean("returnable").notNull().default(true),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    featured: boolean("featured").notNull().default(false),
    seoTitle: text("seo_title").notNull().default(""),
    seoDescription: text("seo_description").notNull().default(""),
    weightGrams: integer("weight_grams").notNull().default(300),
    lengthMm: integer("length_mm").notNull().default(300),
    widthMm: integer("width_mm").notNull().default(250),
    heightMm: integer("height_mm").notNull().default(30),
    sizeGuideId: uuid("size_guide_id").references(() => sizeGuides.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: ts("published_at"),
  },
  (t) => [uniqueIndex("products_slug_idx").on(t.slug), index("products_status_idx").on(t.status, t.kind)],
).enableRLS();

export const productOptions = pgTable(
  "product_options",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: smallint("position").notNull().default(0),
    values: text("values").array().notNull(),
  },
  (t) => [index("product_options_product_idx").on(t.productId)],
).enableRLS();

export const variants = pgTable(
  "variants",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    title: text("title").notNull().default("Default"),
    options: jsonb("options").$type<Record<string, string>>().notNull().default({}),
    priceCents: integer("price_cents").notNull(),
    compareAtCents: integer("compare_at_cents"),
    stockMode: text("stock_mode", { enum: STOCK_MODES }).notNull().default("tracked"),
    leadTimeDays: smallint("lead_time_days").notNull().default(0),
    weightGrams: integer("weight_grams"),
    position: smallint("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    onHand: integer("on_hand").notNull().default(0),
    reserved: integer("reserved").notNull().default(0),
    lowStockThreshold: integer("low_stock_threshold"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("variants_sku_idx").on(t.sku),
    index("variants_product_idx").on(t.productId),
    check("variants_price_nonneg", sql`${t.priceCents} >= 0`),
    check("variants_reserved_nonneg", sql`${t.reserved} >= 0`),
  ],
).enableRLS();

/** Append-only stock ledger. `on_hand` on the variant is the running total of these deltas. */
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    delta: integer("delta").notNull(),
    reason: text("reason", { enum: ["received", "adjusted", "sold", "restocked", "correction"] }).notNull(),
    onHandAfter: integer("on_hand_after").notNull(),
    orderId: uuid("order_id"),
    note: text("note").notNull().default(""),
    actorEmail: text("actor_email"),
    createdAt: createdAt(),
  },
  (t) => [index("inventory_movements_variant_idx").on(t.variantId, t.createdAt)],
).enableRLS();

export const productImages = pgTable(
  "product_images",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => media.id, { onDelete: "cascade" }),
    alt: text("alt").notNull().default(""),
    position: smallint("position").notNull().default(0),
    /** Show this image when this option value is chosen, for example a colour. */
    optionValue: text("option_value"),
  },
  (t) => [index("product_images_product_idx").on(t.productId, t.position)],
).enableRLS();

export const collections = pgTable(
  "collections",
  {
    id: id(),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull().default(""),
    mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["manual", "rule"] })
      .notNull()
      .default("manual"),
    rule: jsonb("rule").$type<{ kinds?: string[]; tags?: string[] }>().notNull().default({}),
    status: text("status", { enum: ["draft", "active"] })
      .notNull()
      .default("draft"),
    sortOrder: integer("sort_order").notNull().default(0),
    seoTitle: text("seo_title").notNull().default(""),
    seoDescription: text("seo_description").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("collections_slug_idx").on(t.slug)],
).enableRLS();

export const collectionProducts = pgTable(
  "collection_products",
  {
    collectionId: uuid("collection_id")
      .notNull()
      .references(() => collections.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.productId] })],
).enableRLS();

/** Quantity pricing per product: at `min_qty` or more units (any variant), each costs `unit_price_cents`. */
export const priceBreaks = pgTable(
  "price_breaks",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    minQty: integer("min_qty").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
  },
  (t) => [
    uniqueIndex("price_breaks_product_qty_idx").on(t.productId, t.minQty),
    check("price_breaks_min", sql`${t.minQty} >= 2`),
  ],
).enableRLS();

export const baptismQuotes = pgTable(
  "baptism_quotes",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    position: smallint("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
  },
  (t) => [index("baptism_quotes_product_idx").on(t.productId)],
).enableRLS();

export const giftBoxItems = pgTable(
  "gift_box_items",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    quantity: smallint("quantity").notNull().default(1),
    position: smallint("position").notNull().default(0),
  },
  (t) => [index("gift_box_items_product_idx").on(t.productId)],
).enableRLS();

export const productAddons = pgTable(
  "product_addons",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    addonProductId: uuid("addon_product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    maxQuantity: smallint("max_quantity").notNull().default(5),
    position: smallint("position").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.productId, t.addonProductId] })],
).enableRLS();
