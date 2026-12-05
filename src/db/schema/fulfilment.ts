import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { orders } from "./commerce";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const packaging = pgTable("packaging", {
  id: id(),
  name: text("name").notNull(),
  lengthMm: integer("length_mm").notNull(),
  widthMm: integer("width_mm").notNull(),
  heightMm: integer("height_mm").notNull(),
  maxWeightGrams: integer("max_weight_grams").notNull(),
  emptyWeightGrams: integer("empty_weight_grams").notNull().default(100),
  active: boolean("active").notNull().default(true),
  position: smallint("position").notNull().default(0),
}).enableRLS();

export interface Parcel {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightGrams: number;
  description?: string;
}

export const SHIPMENT_STATUSES = [
  "booked",
  "collected",
  "in_transit",
  "out_for_delivery",
  "at_locker",
  "delivered",
  "failed",
  "cancelled",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const shipments = pgTable(
  "shipments",
  {
    id: id(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    // "courier_guy": shipments from before Pudo was the only courier.
    provider: text("provider", { enum: ["courier_guy", "pudo", "manual"] }).notNull(),
    serviceCode: text("service_code").notNull().default(""),
    serviceName: text("service_name").notNull().default(""),
    status: text("status", { enum: SHIPMENT_STATUSES }).notNull().default("booked"),
    providerShipmentId: text("provider_shipment_id"),
    trackingReference: text("tracking_reference"),
    trackingUrl: text("tracking_url"),
    labelUrl: text("label_url"),
    quotedCents: integer("quoted_cents"),
    chargedCents: integer("charged_cents"),
    parcels: jsonb("parcels").$type<Parcel[]>().notNull().default([]),
    raw: jsonb("raw"),
    bookedAt: ts("booked_at").notNull().defaultNow(),
    deliveredAt: ts("delivered_at"),
    lastTrackedAt: ts("last_tracked_at"),
  },
  (t) => [
    index("shipments_order_idx").on(t.orderId),
    index("shipments_tracking_idx").on(t.trackingReference),
    index("shipments_status_idx").on(t.status),
  ],
).enableRLS();

export const shipmentEvents = pgTable(
  "shipment_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    shipmentId: uuid("shipment_id")
      .notNull()
      .references(() => shipments.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    message: text("message").notNull().default(""),
    location: text("location").notNull().default(""),
    occurredAt: ts("occurred_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shipment_events_unique_idx").on(t.shipmentId, t.occurredAt, t.status)],
).enableRLS();

/**
 * Delivery prices offered at checkout, kept server-side. The customer picks a quote id, so the
 * amount charged is the amount we were quoted, never a number posted by the browser.
 */
export const checkoutQuotes = pgTable(
  "checkout_quotes",
  {
    id: id(),
    cartId: uuid("cart_id").notNull(),
    method: text("method", { enum: ["pudo", "pudo_door", "pickup"] }).notNull(),
    serviceCode: text("service_code").notNull(),
    serviceName: text("service_name").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** What the courier charges us for this option, when known. Never shown to the customer. */
    costCents: integer("cost_cents"),
    fallback: boolean("fallback").notNull().default(false),
    estimate: text("estimate"),
    addressKey: text("address_key").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("checkout_quotes_cart_idx").on(t.cartId)],
).enableRLS();
