import { eq } from "drizzle-orm";
import { type Db, schema } from "@/db/client";
import { createProduct, setBaptismQuotes, setOptions, updateProduct } from "@/server/catalog/admin";
import { actor } from "./helpers";

export const CATALOG_TABLES = [
  "products",
  "variants",
  "product_options",
  "inventory_movements",
  "price_breaks",
  "baptism_quotes",
  "gift_box_items",
  "product_addons",
  "collections",
  "collection_products",
  "product_images",
  "media",
  "audit_log",
];

export const COMMERCE_TABLES = [
  ...CATALOG_TABLES,
  "carts",
  "cart_lines",
  "orders",
  "order_lines",
  "order_events",
  "stock_reservations",
  "payments",
  "refunds",
  "coupons",
  "coupon_redemptions",
  "order_counters",
  "customers",
  "addresses",
  "wishlist_items",
  "checkout_quotes",
  "jobs",
  "settings",
  "notifications_log",
  "integration_configs",
  "webhook_inbox",
  "api_call_log",
  "system_events",
  "shipments",
  "shipment_events",
  "packaging",
  "reviews",
  "quote_requests",
  "analytics_events",
  "notification_templates",
  "consents",
  "pages",
  "page_versions",
  "announcements",
  "faqs",
  "navigation_menus",
];

export const core = (over: Record<string, unknown> = {}) => ({
  title: "Faith Over Fear Tee",
  kind: "standard",
  status: "draft",
  subtitle: "",
  description: "Heavyweight cotton.",
  tags: ["tees"],
  featured: false,
  seoTitle: "",
  seoDescription: "",
  weightGrams: 300,
  lengthMm: 300,
  widthMm: 250,
  heightMm: 30,
  sizeGuideId: null,
  sortOrder: 0,
  ...over,
});

/** An active standard tee with sizes S and M, 10 of each in stock, priced at R350. */
export async function makeTee(db: Db, over: Record<string, unknown> = {}, stock = 10) {
  const id = await createProduct(db, actor, core(over), 35_000);
  await setOptions(db, actor, id, [{ name: "Size", values: ["S", "M"] }]);
  await db.update(schema.variants).set({ onHand: stock }).where(eq(schema.variants.productId, id));
  await updateProduct(db, actor, id, core({ ...over, status: "active" }));
  const vs = await db
    .select()
    .from(schema.variants)
    .where(eq(schema.variants.productId, id))
    .orderBy(schema.variants.position);
  return { id, variants: vs };
}

export async function makeBaptismShirt(db: Db) {
  const id = await createProduct(
    db,
    actor,
    core({ title: "Baptism Shirt", kind: "baptism", tags: ["baptism"] }),
    42_000,
  );
  await setBaptismQuotes(db, actor, id, [
    { text: "Buried with Him, raised to walk in new life", active: true },
    { text: "Old things passed away, all things new", active: true },
  ]);
  await updateProduct(
    db,
    actor,
    id,
    core({ title: "Baptism Shirt", kind: "baptism", tags: ["baptism"], status: "active" }),
  );
  const vs = await db.select().from(schema.variants).where(eq(schema.variants.productId, id));
  const qs = await db
    .select()
    .from(schema.baptismQuotes)
    .where(eq(schema.baptismQuotes.productId, id))
    .orderBy(schema.baptismQuotes.position);
  return { id, variants: vs, quotes: qs };
}
