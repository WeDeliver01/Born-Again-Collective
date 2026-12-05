import "server-only";
import { timingSafeEqual } from "node:crypto";
import { and, eq, isNull, lt, notInArray, or } from "drizzle-orm";
import { type Db, type DbOrTx, schema } from "@/db/client";
import type { Address } from "@/db/schema/commerce";
import type { Actor } from "@/server/audit";
import { callApi } from "@/server/integrations/http";
import {
  getIntegrationCredentials,
  getStoredCredentials,
  markIntegrationResult,
} from "@/server/integrations/service";
import { logger } from "@/server/logger";
import { OrderError } from "@/server/orders/lifecycle";
import { registerWebhookSource, WebhookRejected } from "@/server/payments/webhooks";
import type { SettingValue } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { parcelsForOrder } from "./packing";
import { registerRateProvider } from "./providers";
import {
  applyTracking,
  cancelShipmentRecord,
  lockShippableOrder,
  recordShipment,
  type TrackingEvent,
} from "./shipments";
import type { Parcel, Rate } from "./types";

/**
 * The Courier Guy through ShipLogic (api.shiplogic.com).
 *
 * Request shapes follow the client in the Delicate Courier build, which was checked against the
 * live API:
 * - POST /v2/rates: contact nested inside each address; service_level_code present even if empty;
 *   rates come back with a nested service_level { code, name, delivery_date_from/to } and a
 *   rand amount; a 200 with rates: null means "no rate" (usually an address ShipLogic could not
 *   place).
 * - POST /v2/shipments: contacts as siblings of the addresses; customer_reference is our order
 *   number, and GET /v2/shipments?customer_reference= finds a booking we may have made already.
 *   Creation can be slow on vague addresses, so the timeout is long.
 * - GET /v2/shipments/label?id= returns { url }, a short lived signed link that must be opened
 *   without our Authorization header.
 * - POST /v2/shipments/cancel with { tracking_reference } (the path-style cancel returns 404).
 * - GET /v2/tracking/shipments?tracking_reference= for tracking.
 */
const API = "https://api.shiplogic.com";
const BOOKING_TIMEOUT_MS = 100_000;

type StoreProfile = SettingValue<"store.profile">;

function slAddress(a: Address, withContact: boolean, email?: string) {
  return {
    type: a.company ? "business" : "residential",
    ...(a.company ? { company: a.company } : {}),
    street_address: [a.line1, a.line2].filter(Boolean).join(", "),
    ...(a.suburb ? { local_area: a.suburb } : {}),
    city: a.city,
    zone: a.province,
    country: "ZA",
    code: a.postalCode,
    ...(withContact ? { contact: slContact(a, email) } : {}),
  };
}

function slContact(a: Pick<Address, "firstName" | "lastName" | "phone">, email?: string) {
  return {
    name: `${a.firstName} ${a.lastName}`.trim(),
    mobile_number: a.phone,
    ...(email ? { email } : {}),
  };
}

/** The studio, from Store profile. Null until the admin has filled in the address. */
export function senderAddress(p: StoreProfile): Address | null {
  if (!p.addressLine1 || !p.city || !p.province || !p.postalCode) return null;
  return {
    firstName: p.name,
    lastName: "",
    phone: p.supportPhone,
    company: p.name,
    line1: p.addressLine1,
    line2: p.addressLine2 || undefined,
    city: p.city,
    province: p.province,
    postalCode: p.postalCode,
  };
}

export function slParcels(parcels: Parcel[]) {
  return parcels.map((p) => ({
    ...(p.description ? { packaging: p.description, parcel_description: p.description } : {}),
    submitted_length_cm: Math.max(1, Math.round(p.lengthMm / 10)),
    submitted_width_cm: Math.max(1, Math.round(p.widthMm / 10)),
    submitted_height_cm: Math.max(1, Math.round(p.heightMm / 10)),
    submitted_weight_kg: Math.max(0.1, Math.round(p.weightGrams / 100) / 10),
  }));
}

interface SlRate {
  rate?: number;
  service_level?: { code?: string; name?: string; delivery_date_from?: string; delivery_date_to?: string };
}

const dayFormat = new Intl.DateTimeFormat("en-ZA", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "Africa/Johannesburg",
});

export function rateFromShipLogic(r: SlRate): Rate | null {
  const code = r.service_level?.code;
  if (!code || code === "SPX" || !(Number(r.rate) > 0)) return null;
  const to = r.service_level?.delivery_date_to ?? r.service_level?.delivery_date_from;
  const date = to ? new Date(to) : null;
  return {
    method: "courier_guy",
    serviceCode: code,
    serviceName: `The Courier Guy, ${r.service_level?.name ?? code}`,
    amountCents: Math.round(Number(r.rate) * 100),
    estimate: date && !Number.isNaN(date.getTime()) ? `Arrives by ${dayFormat.format(date)}` : undefined,
  };
}

/** Live prices for an address. Null means "ask the fallback". */
export async function courierGuyRates(
  db: DbOrTx,
  req: { address: Address; parcels: Parcel[]; declaredValueCents: number; correlationId: string },
): Promise<Rate[] | null> {
  const creds = await getIntegrationCredentials(db, "courier_guy");
  if (!creds?.config.apiKey) return null;
  const from = senderAddress(await getSetting(db, "store.profile"));
  if (!from) return null;
  const res = await callApi<{ rates?: SlRate[] | null }>(db, {
    integration: "courier_guy",
    operation: "rates",
    method: "POST",
    url: `${API}/v2/rates`,
    headers: { authorization: `Bearer ${creds.config.apiKey}` },
    body: {
      collection_address: slAddress(from, true),
      delivery_address: slAddress(req.address, true),
      parcels: slParcels(req.parcels),
      declared_value: Math.round(req.declaredValueCents) / 100,
      service_level_code: "",
      ...(creds.config.accountReference
        ? { account_id: Number(creds.config.accountReference) || undefined }
        : {}),
    },
    timeoutMs: 8_000,
    correlationId: req.correlationId,
  });
  if (!res.ok) {
    await markIntegrationResult(db, "courier_guy", `Rates HTTP ${res.status}`);
    return null;
  }
  const rates = (res.data?.rates ?? []).map(rateFromShipLogic).filter((r): r is Rate => r !== null);
  if (rates.length) await markIntegrationResult(db, "courier_guy", null);
  // Cheapest first; three service levels is plenty of choice at checkout.
  return rates.sort((a, b) => a.amountCents - b.amountCents).slice(0, 3);
}

registerRateProvider({
  method: "courier_guy",
  rates: (db, req) =>
    req.address ? courierGuyRates(db, { ...req, address: req.address }) : Promise.resolve(null),
});

interface SlShipment {
  id?: number | string;
  short_tracking_reference?: string;
  tracking_reference?: string;
  custom_tracking_reference?: string;
  status?: string;
  rate?: number;
  service_level_code?: string;
  message?: string;
}

const shipmentRef = (s: SlShipment) =>
  s.short_tracking_reference ?? s.tracking_reference ?? s.custom_tracking_reference ?? null;

async function credsOrThrow(db: DbOrTx) {
  const creds = await getStoredCredentials(db, "courier_guy");
  if (!creds?.config.apiKey) throw new OrderError("Set up The Courier Guy in Integrations first.");
  return creds;
}

/** A booking we already made for this order, if any (a crash or timeout after ShipLogic said yes). */
async function findExistingBooking(
  db: DbOrTx,
  apiKey: string,
  orderNumber: string,
): Promise<SlShipment | null> {
  const res = await callApi<{ shipments?: SlShipment[] } | SlShipment[]>(db, {
    integration: "courier_guy",
    operation: "find_shipment",
    method: "GET",
    url: `${API}/v2/shipments?customer_reference=${encodeURIComponent(orderNumber)}`,
    headers: { authorization: `Bearer ${apiKey}` },
    timeoutMs: 15_000,
  }).catch(() => null);
  if (!res?.ok) return null;
  const list = Array.isArray(res.data) ? res.data : (res.data?.shipments ?? []);
  return (
    list.find(
      (s) =>
        s.id &&
        !String(s.status ?? "")
          .toLowerCase()
          .includes("cancel"),
    ) ?? null
  );
}

export interface BookingInput {
  serviceCode: string;
  specialInstructions?: string;
}

/**
 * Book The Courier Guy for an order. Three steps, so a crash or a double click never books twice
 * or loses a booking: claim the order with a placeholder shipment (committed), call ShipLogic
 * outside any transaction (after checking for a booking we made already), then record the result.
 */
export async function bookCourierGuy(db: Db, actor: Actor, orderId: string, input: BookingInput) {
  const serviceCode = input.serviceCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,12}$/.test(serviceCode))
    throw new OrderError("Choose a service level.", { serviceCode: "Required" });
  const { order, placeholderId, parcels } = await db.transaction(async (tx) => {
    const order = await lockShippableOrder(tx, orderId);
    if (order.delivery?.method !== "courier_guy")
      throw new OrderError("This order is not for The Courier Guy. Record the shipment by hand instead.");
    if (!order.shippingAddress) throw new OrderError("This order has no delivery address.");
    await credsOrThrow(tx);
    const parcels = await parcelsForOrder(tx, orderId);
    const [row] = await tx
      .insert(schema.shipments)
      .values({ orderId, provider: "courier_guy", serviceCode, status: "booked", parcels })
      .returning({ id: schema.shipments.id });
    return { order, placeholderId: row!.id, parcels };
  });

  const release = (reason: string) =>
    db.transaction(async (tx) => {
      await tx.delete(schema.shipments).where(eq(schema.shipments.id, placeholderId));
      await tx.insert(schema.orderEvents).values({
        orderId,
        type: "booking_failed",
        message: `Courier booking failed: ${reason}`,
        actorEmail: actor.email,
      });
    });

  try {
    const creds = await credsOrThrow(db);
    const [profile, booking] = await Promise.all([
      getSetting(db, "store.profile"),
      getSetting(db, "shipping.booking"),
    ]);
    const from = senderAddress(profile);
    if (!from) throw new OrderError("Fill in the store address in Settings > Store profile first.");
    const to = order.shippingAddress!;

    let created = await findExistingBooking(db, creds.config.apiKey!, order.number);
    if (!created) {
      const res = await callApi<SlShipment>(db, {
        integration: "courier_guy",
        operation: "create_shipment",
        method: "POST",
        url: `${API}/v2/shipments`,
        headers: { authorization: `Bearer ${creds.config.apiKey}` },
        body: {
          collection_address: slAddress(from, false),
          collection_contact: slContact(from, profile.supportEmail || undefined),
          delivery_address: slAddress(to, false),
          delivery_contact: slContact(to, order.email),
          parcels: slParcels(parcels),
          service_level_code: serviceCode,
          customer_reference: order.number,
          declared_value: Math.round(order.subtotalCents - order.discountCents) / 100,
          mute_notifications: false,
          ...(booking.collectionInstructions
            ? { special_instructions_collection: booking.collectionInstructions }
            : {}),
          ...(input.specialInstructions
            ? { special_instructions_delivery: input.specialInstructions.slice(0, 240) }
            : {}),
        },
        timeoutMs: BOOKING_TIMEOUT_MS,
        correlationId: order.number,
      });
      if (!res.ok || !res.data?.id) {
        const why = res.data?.message ?? (res.text ? res.text.slice(0, 200) : `HTTP ${res.status}`);
        await markIntegrationResult(db, "courier_guy", `Booking failed: ${why}`);
        throw new OrderError(`ShipLogic did not book this: ${why}`);
      }
      created = res.data;
    }
    await markIntegrationResult(db, "courier_guy", null);
    const shipment = await db.transaction(async (tx) => {
      const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
      return recordShipment(
        tx,
        actor,
        o!,
        {
          provider: "courier_guy",
          serviceCode: created!.service_level_code ?? serviceCode,
          serviceName: `The Courier Guy, ${created!.service_level_code ?? serviceCode}`,
          providerShipmentId: String(created!.id),
          trackingReference: shipmentRef(created!),
          quotedCents: order.shippingCents,
          chargedCents: created!.rate ? Math.round(created!.rate * 100) : null,
          parcels,
          raw: { id: created!.id, status: created!.status },
        },
        placeholderId,
      );
    });
    return shipment;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await release(message).catch((e) => logger.error({ err: e }, "could not release booking placeholder"));
    throw err instanceof OrderError ? err : new OrderError(`Booking did not go through: ${message}`);
  }
}

/** A fresh signed label link. Opened by the admin's browser directly. */
export async function courierGuyLabelUrl(db: DbOrTx, shipmentId: string): Promise<string> {
  const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipmentId));
  if (!s?.providerShipmentId || s.provider !== "courier_guy")
    throw new OrderError("This shipment has no courier label.");
  const creds = await credsOrThrow(db);
  const res = await callApi<{ url?: string }>(db, {
    integration: "courier_guy",
    operation: "label",
    method: "GET",
    url: `${API}/v2/shipments/label?id=${encodeURIComponent(s.providerShipmentId)}`,
    headers: { authorization: `Bearer ${creds.config.apiKey}` },
  });
  if (!res.ok || !res.data?.url)
    throw new OrderError("ShipLogic did not return a label. Try again in a minute.");
  return res.data.url;
}

/** Cancel with ShipLogic, then here. */
export async function cancelCourierGuy(db: Db, actor: Actor, shipmentId: string, reason: string) {
  const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipmentId));
  if (!s) throw new OrderError("Shipment not found");
  // Only bookings made from here are cancelled with ShipLogic; one recorded by hand has no id there.
  if (
    s.provider === "courier_guy" &&
    s.providerShipmentId &&
    s.trackingReference &&
    s.status !== "cancelled"
  ) {
    if (s.status !== "booked")
      throw new OrderError("The courier already has this parcel. Contact them to stop it.");
    const creds = await credsOrThrow(db);
    const res = await callApi<{ status?: string; message?: string }>(db, {
      integration: "courier_guy",
      operation: "cancel_shipment",
      method: "POST",
      url: `${API}/v2/shipments/cancel`,
      headers: { authorization: `Bearer ${creds.config.apiKey}` },
      body: { tracking_reference: s.trackingReference },
    });
    if (!res.ok)
      throw new OrderError(`ShipLogic did not cancel it: ${res.data?.message ?? `HTTP ${res.status}`}`);
  }
  await db.transaction((tx) => cancelShipmentRecord(tx, actor, shipmentId, reason));
}

interface SlTrackingEvent {
  status?: string;
  date?: string;
  event_time?: string;
  time?: string;
  message?: string;
  description?: string;
  location?: string;
}

export function parseTrackingEvents(events: SlTrackingEvent[] | undefined): TrackingEvent[] {
  return (events ?? []).map((e) => ({
    status: e.status ?? e.description ?? "",
    message: e.message ?? e.description ?? "",
    location: e.location ?? "",
    occurredAt: new Date(e.date ?? e.event_time ?? e.time ?? ""),
  }));
}

/** Ask ShipLogic where a parcel is and apply it. */
export async function trackCourierGuy(db: DbOrTx, shipmentId: string) {
  const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipmentId));
  if (!s?.trackingReference || s.provider !== "courier_guy") return null;
  const creds = await getStoredCredentials(db, "courier_guy");
  if (!creds?.config.apiKey) return null;
  const res = await callApi<{ shipments?: (SlShipment & { tracking_events?: SlTrackingEvent[] })[] }>(db, {
    integration: "courier_guy",
    operation: "tracking",
    method: "GET",
    url: `${API}/v2/tracking/shipments?tracking_reference=${encodeURIComponent(s.trackingReference)}`,
    headers: { authorization: `Bearer ${creds.config.apiKey}` },
  });
  if (!res.ok) {
    await db
      .update(schema.shipments)
      .set({ lastTrackedAt: new Date() })
      .where(eq(schema.shipments.id, shipmentId));
    return null;
  }
  const found = res.data?.shipments?.[0];
  if (!found) return null;
  return applyTracking(db, shipmentId, {
    status: found.status ?? null,
    events: parseTrackingEvents(found.tracking_events),
  });
}

/** Job: check every open Courier Guy shipment that has not been checked recently. */
export async function trackOpenShipments(db: Db, now = new Date()): Promise<number> {
  const booking = await getSetting(db, "shipping.booking");
  const due = new Date(now.getTime() - booking.trackEveryMinutes * 60_000);
  const open = await db
    .select({ id: schema.shipments.id })
    .from(schema.shipments)
    .where(
      and(
        eq(schema.shipments.provider, "courier_guy"),
        notInArray(schema.shipments.status, ["delivered", "cancelled"]),
        or(isNull(schema.shipments.lastTrackedAt), lt(schema.shipments.lastTrackedAt, due)),
      ),
    )
    .limit(100);
  for (const s of open) {
    try {
      await db.transaction((tx) => trackCourierGuy(tx, s.id));
    } catch (err) {
      logger.warn({ err, shipmentId: s.id }, "tracking check failed");
    }
  }
  return open.length;
}

function equalSecret(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * ShipLogic tracking webhook. ShipLogic sends the auth key chosen in its portal verbatim in the
 * Authorization header (no "Bearer"); X-Webhook-Secret is also accepted.
 */
registerWebhookSource({
  source: "shiplogic",
  async verify(db, d) {
    const creds = await getStoredCredentials(db, "courier_guy");
    const secret = creds?.config.webhookSecret;
    if (!secret) throw new WebhookRejected("No tracking webhook auth key is set");
    const offered = (d.headers.authorization ?? d.headers["x-webhook-secret"] ?? "").replace(
      /^Bearer\s+/i,
      "",
    );
    if (!offered || !equalSecret(offered, secret)) throw new WebhookRejected("Auth key does not match");
    let body: SlShipment & {
      tracking_events?: SlTrackingEvent[];
      data?: SlShipment & { tracking_events?: SlTrackingEvent[] };
    };
    try {
      body = JSON.parse(d.body);
    } catch {
      throw new WebhookRejected("Body is not JSON");
    }
    const data = body.data ?? body;
    const ref = shipmentRef(data);
    const events = parseTrackingEvents(data.tracking_events);
    const latest = [...events].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())[0];
    return {
      eventId: `${ref ?? data.id ?? "unknown"}:${data.status ?? latest?.status ?? ""}:${latest?.occurredAt.toISOString() ?? ""}`,
      async apply(tx) {
        const conds = [
          ...(ref ? [eq(schema.shipments.trackingReference, ref)] : []),
          ...(data.id ? [eq(schema.shipments.providerShipmentId, String(data.id))] : []),
        ];
        if (!conds.length) return "No tracking reference";
        const [s] = await tx
          .select()
          .from(schema.shipments)
          .where(or(...conds));
        if (!s) return `No shipment for ${ref ?? data.id}`;
        const status = await applyTracking(tx, s.id, { status: data.status ?? null, events });
        return `Shipment ${status ?? "unchanged"}`;
      },
    };
  },
});
