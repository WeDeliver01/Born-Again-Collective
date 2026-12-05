import "server-only";
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import type { ShipmentStatus } from "@/db/schema/fulfilment";
import { type Actor, audit, SYSTEM_ACTOR } from "@/server/audit";
import { enqueue } from "@/server/jobs/queue";
import { whatsappReady } from "@/server/messaging/whatsapp";
import { orderUrl } from "@/server/orders/context";
import { addOrderEvent } from "@/server/orders/events";
import { OrderError, setOrderStatus } from "@/server/orders/lifecycle";
import { getSetting } from "@/server/settings/service";
import { recordSystemEvent } from "@/server/system-events";
import type { Parcel } from "./types";

const T = schema;

type ShipmentRow = typeof T.shipments.$inferSelect;
type OrderRow = typeof T.orders.$inferSelect;

export const CARRIER_NAMES: Record<string, string> = {
  courier_guy: "The Courier Guy", // Shipments from before Pudo was the only courier.
  pudo: "Pudo",
};

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  booked: "Booked",
  collected: "Collected by courier",
  in_transit: "In transit",
  out_for_delivery: "Out for delivery",
  at_locker: "At the locker",
  delivered: "Delivered",
  failed: "Delivery failed",
  cancelled: "Cancelled",
};

/** Progress order. A late or repeated update never moves a shipment backwards. */
const RANK: Record<ShipmentStatus, number> = {
  booked: 0,
  collected: 1,
  in_transit: 2,
  failed: 3,
  out_for_delivery: 4,
  at_locker: 4,
  delivered: 5,
  cancelled: 6,
};

/**
 * Couriers send free text ("collected", "in-transit", "out-for-delivery", "delivered",
 * "failed-delivery", "cancelled" and variants). Matched loosely, as in the route optimiser.
 */
export function mapCourierStatus(raw: string | null | undefined): ShipmentStatus | null {
  const s = String(raw ?? "")
    .toLowerCase()
    .trim()
    .replace(/[-_]+/g, " ");
  if (!s) return null;
  if (s.includes("cancel")) return "cancelled";
  if (s.includes("fail") || s.includes("return") || s.includes("undeliverable") || s.includes("exception"))
    return "failed";
  if (
    s.includes("delivered") ||
    s.includes("proof of delivery") ||
    s === "pod" ||
    s.includes("delivery completed")
  )
    return "delivered";
  if (s.includes("locker") || s.includes("ready for collection")) return "at_locker";
  if (s.includes("out for delivery") || s.includes("on vehicle") || s.includes("with driver"))
    return "out_for_delivery";
  if (s.includes("transit") || s.includes("hub") || s.includes("en route") || s.includes("branch"))
    return "in_transit";
  if (s.includes("collected") || s.includes("picked up") || s.includes("collection complete"))
    return "collected";
  return null;
}

export function isTerminal(status: ShipmentStatus) {
  return status === "delivered" || status === "cancelled";
}

/** Where a customer follows their parcel. Without a courier tracking page, their own order page. */
export async function trackingUrlFor(
  db: DbOrTx,
  provider: string,
  reference: string | null,
  order: Pick<OrderRow, "number" | "accessToken">,
  given?: string | null,
): Promise<string> {
  if (given) return given;
  if (provider !== "manual" && reference) {
    const booking = await getSetting(db, "shipping.booking");
    if (booking.trackingUrlTemplate)
      return booking.trackingUrlTemplate.replace("{ref}", encodeURIComponent(reference));
  }
  return orderUrl(order);
}

export interface NewShipment {
  provider: "pudo" | "manual";
  serviceCode?: string;
  serviceName?: string;
  providerShipmentId?: string | null;
  trackingReference: string | null;
  trackingUrl?: string | null;
  quotedCents?: number | null;
  chargedCents?: number | null;
  parcels?: Parcel[];
  raw?: unknown;
}

/** Lock the order and check it can be sent: paid, being prepared, not already with a courier. */
export async function lockShippableOrder(db: DbOrTx, orderId: string): Promise<OrderRow> {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId)).for("update");
  if (!o) throw new OrderError("Order not found");
  if (o.paymentStatus === "unpaid") throw new OrderError("This order is not paid yet.");
  if (o.status !== "processing") throw new OrderError("Only orders being prepared can be sent.");
  if (o.delivery?.method === "pickup") throw new OrderError("This order is for collection, not delivery.");
  const active = await db
    .select({ id: T.shipments.id })
    .from(T.shipments)
    .where(and(eq(T.shipments.orderId, orderId), ne(T.shipments.status, "cancelled")));
  if (active.length) throw new OrderError("This order already has a shipment. Cancel it first.");
  return o;
}

/**
 * Record a shipment and mark the order shipped: order event, customer email with tracking, and
 * the first tracking check for courier bookings.
 */
export async function recordShipment(
  db: DbOrTx,
  actor: Actor,
  order: OrderRow,
  s: NewShipment,
  existingId?: string,
): Promise<ShipmentRow> {
  const trackingUrl = await trackingUrlFor(db, s.provider, s.trackingReference, order, s.trackingUrl);
  const values = {
    orderId: order.id,
    provider: s.provider,
    serviceCode: s.serviceCode ?? "",
    serviceName: s.serviceName ?? "",
    status: "booked" as const,
    providerShipmentId: s.providerShipmentId ?? null,
    trackingReference: s.trackingReference,
    trackingUrl,
    quotedCents: s.quotedCents ?? null,
    chargedCents: s.chargedCents ?? null,
    parcels: s.parcels ?? [],
    raw: (s.raw as object) ?? null,
    bookedAt: new Date(),
  };
  const [row] = existingId
    ? await db.update(T.shipments).set(values).where(eq(T.shipments.id, existingId)).returning()
    : await db.insert(T.shipments).values(values).returning();
  await db
    .update(T.orders)
    .set({ status: "shipped", updatedAt: new Date() })
    .where(eq(T.orders.id, order.id));
  const carrier = s.provider === "manual" ? s.serviceName || "the courier" : CARRIER_NAMES[s.provider]!;
  await addOrderEvent(
    db,
    order.id,
    "shipped",
    s.trackingReference
      ? `Shipped with ${carrier}, tracking ${s.trackingReference}`
      : `Shipped with ${carrier}`,
    { actorEmail: actor.email, visibleToCustomer: true, data: { shipmentId: row!.id } },
  );
  await audit(db, actor, {
    action: "order.shipped",
    entityType: "order",
    entityId: order.id,
    after: { shipmentId: row!.id, provider: s.provider, trackingReference: s.trackingReference },
  });
  await enqueue(
    db,
    "notify.email",
    {
      template: "order_shipped",
      orderId: order.id,
      vars: { courierName: carrier, trackingNumber: s.trackingReference ?? "", trackingUrl },
    },
    { dedupeKey: `email:order_shipped:${row!.id}` },
  );
  if (await whatsappReady(db, "order_shipped"))
    await enqueue(
      db,
      "notify.whatsapp",
      { kind: "order_shipped", orderId: order.id, params: [trackingUrl ?? ""] },
      { dedupeKey: `whatsapp:order_shipped:${row!.id}` },
    );
  return row!;
}

export const manualShipmentSchema = z.object({
  carrier: z.enum(["pudo", "other"]),
  carrierName: z.string().trim().max(80).default(""),
  trackingReference: z.string().trim().min(3, "Enter the tracking number").max(80),
  trackingUrl: z.union([z.url(), z.literal("")]).default(""),
});

/** The admin booked the parcel elsewhere (the Pudo portal, a counter) and records the tracking. */
export async function createManualShipment(
  db: DbOrTx,
  actor: Actor,
  orderId: string,
  raw: z.input<typeof manualShipmentSchema>,
) {
  const parsed = manualShipmentSchema.safeParse(raw);
  if (!parsed.success)
    throw new OrderError(
      parsed.error.issues[0]?.message ?? "Check the shipment",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const input = parsed.data;
  if (input.carrier === "other" && !input.carrierName)
    throw new OrderError("Name the courier.", { carrierName: "Required" });
  const order = await lockShippableOrder(db, orderId);
  return recordShipment(db, actor, order, {
    provider: input.carrier === "other" ? "manual" : input.carrier,
    serviceName: input.carrier === "other" ? input.carrierName : CARRIER_NAMES[input.carrier],
    trackingReference: input.trackingReference,
    trackingUrl: input.trackingUrl || null,
  });
}

export interface TrackingEvent {
  status: string;
  message: string;
  location: string;
  occurredAt: Date;
}

/**
 * Apply a tracking update from the courier (poll or webhook). Events are stored once each; the
 * shipment only moves forward; delivery completes the order and emails the customer.
 */
export async function applyTracking(
  db: DbOrTx,
  shipmentId: string,
  update: { status: string | null; events: TrackingEvent[] },
): Promise<ShipmentStatus | null> {
  const [s] = await db.select().from(T.shipments).where(eq(T.shipments.id, shipmentId)).for("update");
  if (!s) return null;
  const events = update.events.filter((e) => !Number.isNaN(e.occurredAt.getTime()));
  if (events.length)
    await db
      .insert(T.shipmentEvents)
      .values(
        events.map((e) => ({
          shipmentId,
          status: e.status.slice(0, 80),
          message: e.message.slice(0, 500),
          location: e.location.slice(0, 200),
          occurredAt: e.occurredAt,
        })),
      )
      .onConflictDoNothing();
  const latest = [...events].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
  const next = mapCourierStatus(update.status) ?? mapCourierStatus(latest?.status);
  const now = new Date();
  if (!next || isTerminal(s.status) || RANK[next] <= RANK[s.status]) {
    await db.update(T.shipments).set({ lastTrackedAt: now }).where(eq(T.shipments.id, shipmentId));
    return s.status;
  }
  await db
    .update(T.shipments)
    .set({
      status: next,
      lastTrackedAt: now,
      deliveredAt: next === "delivered" ? (latest?.occurredAt ?? now) : null,
    })
    .where(eq(T.shipments.id, shipmentId));
  const carrier = CARRIER_NAMES[s.provider] ?? s.serviceName;
  if (next === "delivered") {
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, s.orderId));
    if (o?.status === "shipped")
      await setOrderStatus(db, SYSTEM_ACTOR, s.orderId, "delivered", `reported by ${carrier}`);
  } else if (next === "failed") {
    await addOrderEvent(
      db,
      s.orderId,
      "delivery_failed",
      `${carrier} reported a problem: ${update.status ?? latest?.status}`,
    );
    await recordSystemEvent(db, "warning", "shipping", `Delivery problem on a shipment`, {
      orderId: s.orderId,
      shipmentId,
      status: update.status ?? latest?.status ?? null,
    });
  } else if (next === "cancelled") {
    await addOrderEvent(db, s.orderId, "shipment_cancelled", `${carrier} cancelled the shipment`);
  } else {
    await addOrderEvent(db, s.orderId, `shipment_${next}`, SHIPMENT_STATUS_LABELS[next], {
      visibleToCustomer: true,
    });
  }
  return next;
}

/** Admin marks a shipment cancelled here (after cancelling with the courier, or for a manual one). */
export async function cancelShipmentRecord(db: DbOrTx, actor: Actor, shipmentId: string, reason: string) {
  const [s] = await db.select().from(T.shipments).where(eq(T.shipments.id, shipmentId)).for("update");
  if (!s) throw new OrderError("Shipment not found");
  if (s.status === "cancelled") return;
  if (s.status === "delivered") throw new OrderError("This parcel has been delivered.");
  await db.update(T.shipments).set({ status: "cancelled" }).where(eq(T.shipments.id, shipmentId));
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, s.orderId)).for("update");
  if (o?.status === "shipped")
    await db
      .update(T.orders)
      .set({ status: "processing", updatedAt: new Date() })
      .where(eq(T.orders.id, o.id));
  await addOrderEvent(db, s.orderId, "shipment_cancelled", `Shipment cancelled: ${reason}`, {
    actorEmail: actor.email,
  });
  await audit(db, actor, {
    action: "shipment.cancelled",
    entityType: "shipment",
    entityId: shipmentId,
    after: { reason, trackingReference: s.trackingReference },
  });
}
