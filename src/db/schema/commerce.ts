import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  inet,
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
import { products, variants } from "./catalog";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

export interface Address {
  firstName: string;
  lastName: string;
  company?: string;
  phone: string;
  line1: string;
  line2?: string;
  suburb?: string;
  city: string;
  province: string;
  postalCode: string;
}

/** Customisation captured on a cart or order line. */
export interface Personalisation {
  baptism?: { quoteId: string; quoteText: string; date: string };
  giftMessage?: string;
}

export const customers = pgTable(
  "customers",
  {
    id: id(),
    /** Supabase Auth user id once the customer has an account. */
    userId: uuid("user_id"),
    email: text("email").notNull(),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    whatsappOptIn: boolean("whatsapp_opt_in").notNull().default(false),
    whatsappOptInAt: ts("whatsapp_opt_in_at"),
    acceptedTermsAt: ts("accepted_terms_at"),
    notes: text("notes").notNull().default(""),
    orderCount: integer("order_count").notNull().default(0),
    totalSpentCents: integer("total_spent_cents").notNull().default(0),
    lastOrderAt: ts("last_order_at"),
    /** POPIA erasure: personal fields are blanked and this is set. Orders keep their totals. */
    erasedAt: ts("erased_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("customers_email_idx").on(t.email), uniqueIndex("customers_user_idx").on(t.userId)],
).enableRLS();

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    address: jsonb("address").$type<Address>().notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("addresses_customer_idx").on(t.customerId)],
).enableRLS();

export const wishlistItems = pgTable(
  "wishlist_items",
  {
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.productId] })],
).enableRLS();

/**
 * Consent history for POPIA: every time a customer gives or withdraws consent, with where it
 * happened. The customer row holds the current state; this holds the proof.
 */
export const CONSENT_KINDS = ["terms", "whatsapp"] as const;
export const consents = pgTable(
  "consents",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: CONSENT_KINDS }).notNull(),
    granted: boolean("granted").notNull(),
    /** checkout, account, admin */
    source: text("source").notNull(),
    ip: inet("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("consents_customer_idx").on(t.customerId, t.createdAt)],
).enableRLS();

export const carts = pgTable(
  "carts",
  {
    id: id(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    email: text("email").notNull().default(""),
    phone: text("phone").notNull().default(""),
    firstName: text("first_name").notNull().default(""),
    whatsappOptIn: boolean("whatsapp_opt_in").notNull().default(false),
    couponCode: text("coupon_code"),
    status: text("status", { enum: ["active", "converted", "merged"] })
      .notNull()
      .default("active"),
    recoveryStage: smallint("recovery_stage").notNull().default(0),
    recoveryOptOut: boolean("recovery_opt_out").notNull().default(false),
    /** When the last reminder (email or WhatsApp) went out. A later order counts as recovered. */
    recoveryLastSentAt: ts("recovery_last_sent_at"),
    recoveryWhatsappAt: ts("recovery_whatsapp_at"),
    lastActivityAt: ts("last_activity_at").notNull().defaultNow(),
    convertedOrderId: uuid("converted_order_id"),
    createdAt: createdAt(),
  },
  (t) => [index("carts_activity_idx").on(t.status, t.lastActivityAt)],
).enableRLS();

export const cartLines = pgTable(
  "cart_lines",
  {
    id: id(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    personalisation: jsonb("personalisation").$type<Personalisation>().notNull().default({}),
    parentLineId: uuid("parent_line_id"),
    createdAt: createdAt(),
  },
  (t) => [index("cart_lines_cart_idx").on(t.cartId), check("cart_lines_qty", sql`${t.quantity} > 0`)],
).enableRLS();

export const coupons = pgTable(
  "coupons",
  {
    id: id(),
    code: text("code").notNull(),
    description: text("description").notNull().default(""),
    type: text("type", { enum: ["percent", "fixed", "free_shipping"] }).notNull(),
    /** Percent (1 to 100) for percent coupons, cents for fixed. */
    value: integer("value").notNull().default(0),
    minSubtotalCents: integer("min_subtotal_cents").notNull().default(0),
    startsAt: ts("starts_at"),
    endsAt: ts("ends_at"),
    usageLimit: integer("usage_limit"),
    usageLimitPerCustomer: integer("usage_limit_per_customer"),
    productIds: uuid("product_ids").array().notNull().default(sql`'{}'::uuid[]`),
    collectionIds: uuid("collection_ids").array().notNull().default(sql`'{}'::uuid[]`),
    active: boolean("active").notNull().default(true),
    timesUsed: integer("times_used").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("coupons_code_idx").on(t.code)],
).enableRLS();

export const couponRedemptions = pgTable(
  "coupon_redemptions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    couponId: uuid("coupon_id")
      .notNull()
      .references(() => coupons.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").notNull(),
    email: text("email").notNull(),
    discountCents: integer("discount_cents").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("coupon_redemptions_order_idx").on(t.couponId, t.orderId),
    index("coupon_redemptions_email_idx").on(t.couponId, t.email),
  ],
).enableRLS();

export const orderCounters = pgTable("order_counters", {
  day: text("day").primaryKey(),
  last: integer("last").notNull(),
}).enableRLS();

export const ORDER_STATUSES = [
  "pending_payment",
  "awaiting_eft",
  "processing",
  "ready_for_pickup",
  "shipped",
  "delivered",
  "collected",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_METHODS = ["yoco", "bobpay", "eft"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
/** Orders placed before Pudo was the only courier may still say "courier_guy"; it is only shown. */
export const DELIVERY_METHODS = ["pudo", "pudo_door", "pickup"] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

export interface DeliverySelection {
  method: DeliveryMethod;
  serviceCode: string;
  serviceName: string;
  amountCents: number;
  /** True when the courier's API did not answer and an admin flat rate was used. */
  fallback: boolean;
  /** The courier's own price at checkout, before markup, when known. */
  costCents?: number;
  estimate?: string;
  locker?: { id: string; name: string; address: string };
}

export const orders = pgTable(
  "orders",
  {
    id: id(),
    number: text("number").notNull(),
    /** Random secret in the guest order link. */
    accessToken: text("access_token").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    email: text("email").notNull(),
    phone: text("phone").notNull().default(""),
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    status: text("status", { enum: ORDER_STATUSES }).notNull(),
    paymentStatus: text("payment_status", { enum: ["unpaid", "paid", "partially_refunded", "refunded"] })
      .notNull()
      .default("unpaid"),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }),
    delivery: jsonb("delivery").$type<DeliverySelection>(),
    shippingAddress: jsonb("shipping_address").$type<Address>(),
    subtotalCents: integer("subtotal_cents").notNull(),
    discountCents: integer("discount_cents").notNull().default(0),
    shippingCents: integer("shipping_cents").notNull().default(0),
    taxCents: integer("tax_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    refundedCents: integer("refunded_cents").notNull().default(0),
    couponCode: text("coupon_code"),
    customerNote: text("customer_note").notNull().default(""),
    source: text("source", { enum: ["web", "quote"] })
      .notNull()
      .default("web"),
    quoteRequestId: uuid("quote_request_id"),
    cartId: uuid("cart_id"),
    expiresAt: ts("expires_at"),
    paidAt: ts("paid_at"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
    reviewRequestedAt: ts("review_requested_at"),
    ip: inet("ip"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_number_idx").on(t.number),
    index("orders_status_idx").on(t.status, t.createdAt),
    index("orders_customer_idx").on(t.customerId),
    index("orders_email_idx").on(t.email),
    index("orders_created_idx").on(t.createdAt),
  ],
).enableRLS();

export const orderLines = pgTable(
  "order_lines",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    parentLineId: uuid("parent_line_id"),
    productId: uuid("product_id"),
    variantId: uuid("variant_id"),
    kind: text("kind").notNull(),
    productTitle: text("product_title").notNull(),
    variantTitle: text("variant_title").notNull().default(""),
    sku: text("sku").notNull().default(""),
    quantity: integer("quantity").notNull(),
    listUnitPriceCents: integer("list_unit_price_cents").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    lineTotalCents: integer("line_total_cents").notNull(),
    personalisation: jsonb("personalisation").$type<Personalisation>().notNull().default({}),
    returnable: boolean("returnable").notNull().default(true),
    weightGrams: integer("weight_grams").notNull().default(0),
    imageMediaId: uuid("image_media_id"),
    leadTimeDays: smallint("lead_time_days").notNull().default(0),
    position: smallint("position").notNull().default(0),
    refundedQuantity: integer("refunded_quantity").notNull().default(0),
  },
  (t) => [index("order_lines_order_idx").on(t.orderId), index("order_lines_product_idx").on(t.productId)],
).enableRLS();

export const stockReservations = pgTable(
  "stock_reservations",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => variants.id, { onDelete: "cascade" }),
    quantity: integer("quantity").notNull(),
    status: text("status", { enum: ["active", "consumed", "released"] })
      .notNull()
      .default("active"),
    createdAt: createdAt(),
  },
  (t) => [index("stock_reservations_order_idx").on(t.orderId)],
).enableRLS();

export const orderEvents = pgTable(
  "order_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    message: text("message").notNull(),
    data: jsonb("data"),
    actorEmail: text("actor_email"),
    visibleToCustomer: boolean("visible_to_customer").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("order_events_order_idx").on(t.orderId, t.createdAt)],
).enableRLS();

export const payments = pgTable(
  "payments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: PAYMENT_METHODS }).notNull(),
    amountCents: integer("amount_cents").notNull(),
    status: text("status", { enum: ["pending", "succeeded", "failed", "cancelled"] })
      .notNull()
      .default("pending"),
    providerRef: text("provider_ref"),
    checkoutId: text("checkout_id"),
    redirectUrl: text("redirect_url"),
    mode: text("mode", { enum: ["live", "sandbox"] })
      .notNull()
      .default("live"),
    raw: jsonb("raw"),
    failureReason: text("failure_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("payments_order_idx").on(t.orderId),
    index("payments_created_idx").on(t.createdAt),
    index("payments_checkout_idx").on(t.checkoutId),
  ],
).enableRLS();

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
    amountCents: integer("amount_cents").notNull(),
    reason: text("reason").notNull(),
    method: text("method", { enum: ["gateway", "manual"] }).notNull(),
    status: text("status", { enum: ["pending", "succeeded", "failed"] }).notNull(),
    providerRef: text("provider_ref"),
    manualReference: text("manual_reference"),
    restock: boolean("restock").notNull().default(false),
    lines: jsonb("lines").$type<{ lineId: string; quantity: number }[]>().notNull().default([]),
    error: text("error"),
    actorEmail: text("actor_email"),
    createdAt: createdAt(),
  },
  (t) => [index("refunds_order_idx").on(t.orderId), check("refunds_positive", sql`${t.amountCents} > 0`)],
).enableRLS();

export const quoteRequests = pgTable(
  "quote_requests",
  {
    id: id(),
    number: text("number").notNull(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull().default(""),
    organisation: text("organisation").notNull().default(""),
    details: text("details").notNull().default(""),
    items: jsonb("items")
      .$type<{ productId?: string; description: string; quantity: number; sizes?: string }[]>()
      .notNull(),
    neededBy: date("needed_by"),
    status: text("status", { enum: ["new", "quoted", "accepted", "declined", "closed"] })
      .notNull()
      .default("new"),
    orderId: uuid("order_id"),
    adminNotes: text("admin_notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("quote_requests_number_idx").on(t.number),
    index("quote_requests_status_idx").on(t.status, t.createdAt),
  ],
).enableRLS();

export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    orderLineId: uuid("order_line_id"),
    customerId: uuid("customer_id"),
    name: text("name").notNull(),
    email: text("email").notNull(),
    rating: smallint("rating").notNull(),
    title: text("title").notNull().default(""),
    body: text("body").notNull(),
    photoMediaIds: uuid("photo_media_ids").array().notNull().default(sql`'{}'::uuid[]`),
    status: text("status", { enum: ["pending", "approved", "rejected"] })
      .notNull()
      .default("pending"),
    verified: boolean("verified").notNull().default(false),
    reply: text("reply").notNull().default(""),
    createdAt: createdAt(),
    moderatedAt: ts("moderated_at"),
  },
  (t) => [
    index("reviews_product_idx").on(t.productId, t.status),
    uniqueIndex("reviews_order_line_idx").on(t.orderLineId),
    check("reviews_rating", sql`${t.rating} between 1 and 5`),
  ],
).enableRLS();

/** Anonymous storefront events for the dashboard. No personal data: a random session id only. */
export const analyticsEvents = pgTable(
  "analytics_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    type: text("type", {
      enum: ["visit", "product_view", "add_to_cart", "checkout_start", "order_placed"],
    }).notNull(),
    sessionId: text("session_id").notNull(),
    productId: uuid("product_id"),
    orderId: uuid("order_id"),
    path: text("path"),
    referrer: text("referrer"),
    createdAt: createdAt(),
  },
  (t) => [
    index("analytics_events_type_created_idx").on(t.type, t.createdAt),
    index("analytics_events_created_idx").on(t.createdAt),
  ],
).enableRLS();
