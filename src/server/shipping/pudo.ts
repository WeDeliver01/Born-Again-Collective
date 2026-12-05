import "server-only";
import { createHash } from "node:crypto";
import { and, eq, isNotNull, isNull, lt, notInArray, or } from "drizzle-orm";
import { type Db, type DbOrTx, schema } from "@/db/client";
import type { Address } from "@/db/schema/commerce";
import type { Actor } from "@/server/audit";
import { viaCache } from "@/server/cache";
import { callApi } from "@/server/integrations/http";
import {
  getIntegrationCredentials,
  getStoredCredentials,
  type IntegrationCredentials,
  markIntegrationResult,
} from "@/server/integrations/service";
import { logger } from "@/server/logger";
import { OrderError } from "@/server/orders/lifecycle";
import type { SettingValue } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { parcelsForOrder } from "./packing";
import {
  applyTracking,
  cancelShipmentRecord,
  lockShippableOrder,
  recordShipment,
  type TrackingEvent,
} from "./shipments";
import type { Parcel, Rate } from "./types";

/**
 * Pudo, to a locker or a door, through The Courier Guy Locker API (docs at api-pudo.co.za). Pudo
 * is the store's only courier.
 *
 * - Every call except labels is under /api/v1 with `Authorization: Bearer <key>`. The docs print
 *   the paths without /api/v1 on api-tcg.co.za; the live hosts answer at /api/v1 and say
 *   "Unauthenticated." without a key, which is how the paths were confirmed.
 * - Labels are at /generate/waybill/{id} and /generate/sticker/{id} with `?api_key=`, and answer
 *   with a short lived signed link to a PDF.
 * - Rates: POST /rates. A locker is `{ terminal_id }` in place of an address. Each rate is one box
 *   size (service_level.code such as "L2LXS - ECO", box_type_name "V4-XS", dimensions in cm and
 *   kg); `rate` is the total in rand including VAT and Pudo's fuel and currency charges.
 * - Shipments: POST /shipments, PUT /shipments/{id} with { status: "cancelled" } to cancel,
 *   GET /tracking/shipments?id= to track. A locker to locker booking returns a `pincode`, which
 *   opens a locker door at the drop-off locker.
 */
const HOSTS = { live: "https://api-pudo.co.za", sandbox: "https://sandbox.api-pudo.co.za" } as const;
const LOCKER_CACHE_MS = 6 * 60 * 60_000;
const BOOKING_TIMEOUT_MS = 60_000;

type PudoSetting = SettingValue<"shipping.pudo">;
type StoreProfile = SettingValue<"store.profile">;

const host = (c: IntegrationCredentials) => HOSTS[c.mode === "sandbox" ? "sandbox" : "live"];
const api = (c: IntegrationCredentials, path: string) => `${host(c)}/api/v1${path}`;
const auth = (c: IntegrationCredentials) => ({ authorization: `Bearer ${c.config.apiKey}` });

/** Rand amounts arrive as strings ("82.50") or numbers. */
export function randToCents(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.replace(/[^\d.-]/g, "")) : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

// ---------------------------------------------------------------------------------------------
// Markup

export type MarkupRule = Pick<PudoSetting, "markupPercent" | "markupFlatCents" | "roundUpToCents">;

/** What the customer pays for a Pudo price: percentage, then the fixed amount, then rounded up. */
export function applyMarkup(costCents: number, rule: MarkupRule): number {
  const marked = costCents + Math.round((costCents * rule.markupPercent) / 100) + rule.markupFlatCents;
  const step = rule.roundUpToCents;
  return step > 0 ? Math.ceil(marked / step) * step : marked;
}

// ---------------------------------------------------------------------------------------------
// Lockers

export interface PudoBox {
  name: string;
  /** Centimetres and kilograms, as Pudo gives them. */
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightKg: number;
}

export interface Locker {
  code: string;
  name: string;
  address: string;
  town: string;
  postalCode: string;
  lat: number | null;
  lng: number | null;
  hours: string;
  boxes: PudoBox[];
}

interface ApiLocker {
  code?: string;
  name?: string;
  latitude?: string | number;
  longitude?: string | number;
  address?: string;
  openinghours?: { day?: string; open_time?: string; close_time?: string }[];
  place?: { town?: string; postalCode?: string };
  lstTypesBoxes?: { name?: string; width?: number; height?: number; length?: number; weight?: number }[];
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Mon-Fri 08:00-17:00, Sat-Sun 08:00-13:00" from Pudo's day by day list. */
export function summariseHours(list: ApiLocker["openinghours"]): string {
  const byDay = new Map(
    (list ?? []).map((h) => [
      String(h.day ?? "").trim(),
      `${String(h.open_time ?? "").slice(0, 5)}-${String(h.close_time ?? "").slice(0, 5)}`,
    ]),
  );
  const parts: string[] = [];
  let i = 0;
  while (i < DAYS.length) {
    const t = byDay.get(DAYS[i]!);
    let j = i;
    while (j + 1 < DAYS.length && byDay.get(DAYS[j + 1]!) === t) j++;
    if (t && t !== "-") {
      const span = i === j ? DAYS[i]!.slice(0, 3) : `${DAYS[i]!.slice(0, 3)}-${DAYS[j]!.slice(0, 3)}`;
      parts.push(`${span} ${t}`);
    }
    i = j + 1;
  }
  return parts.join(", ");
}

/** Pudo's addresses often repeat a part ("Hatfield, Pretoria, Hatfield, Pretoria"). Keep the first of each. */
export function tidyAddress(raw: string): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const part of raw.split(",")) {
    const p = part.trim().replace(/\s+/g, " ");
    const k = p.toLowerCase();
    if (!p || seen.has(k)) continue;
    seen.add(k);
    parts.push(p);
  }
  return parts.join(", ");
}

export function toLocker(l: ApiLocker): Locker | null {
  if (!l.code || !l.name) return null;
  const lat = Number(l.latitude);
  const lng = Number(l.longitude);
  return {
    code: String(l.code).trim(),
    name: String(l.name).trim(),
    address: tidyAddress(String(l.address ?? "")),
    town: String(l.place?.town ?? "").trim(),
    postalCode: String(l.place?.postalCode ?? "").trim(),
    lat: Number.isFinite(lat) && lat !== 0 ? lat : null,
    lng: Number.isFinite(lng) && lng !== 0 ? lng : null,
    hours: summariseHours(l.openinghours),
    boxes: (l.lstTypesBoxes ?? [])
      .filter((b) => b.name)
      .map((b) => ({
        name: String(b.name),
        lengthCm: Number(b.length) || 0,
        widthCm: Number(b.width) || 0,
        heightCm: Number(b.height) || 0,
        weightKg: Number(b.weight) || 0,
      })),
  };
}

/** Every Pudo locker. Kept for six hours: lockers open and close far less often than that. */
export async function listLockers(db: DbOrTx): Promise<Locker[]> {
  const creds = await getIntegrationCredentials(db, "pudo");
  if (!creds?.config.apiKey) return [];
  return viaCache(db, `pudo:lockers:${creds.mode}`, [], LOCKER_CACHE_MS, async () => {
    const res = await callApi<ApiLocker[] | { data?: ApiLocker[] }>(db, {
      integration: "pudo",
      operation: "lockers",
      method: "GET",
      url: api(creds, "/lockers-data"),
      headers: auth(creds),
      timeoutMs: 20_000,
    });
    if (!res.ok) {
      await markIntegrationResult(db, "pudo", `Lockers HTTP ${res.status}`);
      throw new Error(`Pudo lockers HTTP ${res.status}`);
    }
    const raw = Array.isArray(res.data) ? res.data : (res.data?.data ?? []);
    const lockers = raw.map(toLocker).filter((l): l is Locker => l !== null);
    if (!lockers.length) throw new Error("Pudo returned no lockers");
    await markIntegrationResult(db, "pudo", null);
    return lockers;
  });
}

export async function findLocker(db: DbOrTx, code: string): Promise<Locker | null> {
  const want = code.trim().toUpperCase();
  if (!want) return null;
  return (await listLockers(db)).find((l) => l.code.toUpperCase() === want) ?? null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Kilometres between two points. */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export interface LockerMatch extends Omit<Locker, "boxes" | "lat" | "lng"> {
  distanceKm: number | null;
}

/**
 * Lockers matching what the customer typed (every word must appear in the code, name, address,
 * town or postal code), nearest first when we know where they are.
 */
export function rankLockers(
  lockers: Locker[],
  q: { query?: string; lat?: number; lng?: number },
  limit = 8,
): LockerMatch[] {
  const words = norm(q.query ?? "")
    .split(" ")
    .filter(Boolean);
  const near = typeof q.lat === "number" && typeof q.lng === "number";
  if (!words.length && !near) return [];
  const scored: { l: Locker; score: number; km: number | null }[] = [];
  for (const l of lockers) {
    const name = norm(l.name);
    const hay = `${norm(l.code)} ${name} ${norm(l.address)} ${norm(l.town)} ${l.postalCode}`;
    if (!words.every((w) => hay.includes(w))) continue;
    const km = near && l.lat !== null && l.lng !== null ? distanceKm(q.lat!, q.lng!, l.lat, l.lng) : null;
    if (near && km === null) continue;
    const joined = words.join(" ");
    const score =
      norm(l.code) === joined
        ? 0
        : name.startsWith(joined)
          ? 1
          : words.every((w) => name.includes(w))
            ? 2
            : l.postalCode === joined
              ? 3
              : 4;
    scored.push({ l, score, km });
  }
  scored.sort((a, b) =>
    near ? a.km! - b.km! : a.score - b.score || a.l.name.localeCompare(b.l.name, "en-ZA"),
  );
  return scored.slice(0, limit).map(({ l, km }) => ({
    code: l.code,
    name: l.name,
    address: l.address,
    town: l.town,
    postalCode: l.postalCode,
    hours: l.hours,
    distanceKm: km === null ? null : Math.round(km * 10) / 10,
  }));
}

export async function searchLockers(
  db: DbOrTx,
  q: { query?: string; lat?: number; lng?: number },
): Promise<LockerMatch[]> {
  return rankLockers(await listLockers(db), q);
}

// ---------------------------------------------------------------------------------------------
// Rates

interface ApiRate {
  rate?: string | number;
  rate_excluding_vat?: string | number;
  service_level?: {
    code?: string;
    name?: string;
    delivery_date_from?: string;
    delivery_date_to?: string;
    box_type_name?: string;
    dimensions?: { width?: number; height?: number; length?: number; weight?: number };
  };
}

export interface PudoPrice {
  serviceCode: string;
  serviceName: string;
  boxName: string | null;
  costCents: number;
  estimate?: string;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const dayFormat = new Intl.DateTimeFormat("en-ZA", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "Africa/Johannesburg",
});

/** "29 Jul, 2024 08:00 AM" (Pudo's format) or an ISO date, to "Arrives by Mon 29 Jul". */
export function pudoEstimate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})/.exec(raw);
  const month = m ? MONTHS.indexOf(m[2]!.toLowerCase()) : -1;
  const date = m && month >= 0 ? new Date(Date.UTC(Number(m[3]), month, Number(m[1]), 10)) : new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : `Arrives by ${dayFormat.format(date)}`;
}

const sorted3 = (a: number[]) => [...a].sort((x, y) => y - x);

/** Whether a parcel (mm, grams) fits a Pudo box (cm, kg), turning it any way. */
export function fitsBox(p: Parcel, box: Omit<PudoBox, "name">): boolean {
  const b = sorted3([box.lengthCm * 10, box.widthCm * 10, box.heightCm * 10]);
  const d = sorted3([p.lengthMm, p.widthMm, p.heightMm]);
  return b.every((x, i) => x >= d[i]!) && (box.weightKg <= 0 || p.weightGrams <= box.weightKg * 1000);
}

/**
 * The price to charge for a parcel: the cheapest box that it fits, at a locker that has that size.
 * Null when the parcel fits no box Pudo offered.
 */
export function choosePudoRate(rates: ApiRate[], parcel: Parcel, lockerBoxes?: string[]): PudoPrice | null {
  const options = rates
    .map((r) => {
      const sl = r.service_level ?? {};
      const cost = randToCents(r.rate);
      if (!sl.code || cost === null) return null;
      const dims = sl.dimensions;
      const fits = dims
        ? fitsBox(parcel, {
            lengthCm: Number(dims.length) || 0,
            widthCm: Number(dims.width) || 0,
            heightCm: Number(dims.height) || 0,
            weightKg: Number(dims.weight) || 0,
          })
        : rates.length === 1; // A single rate with no size given: Pudo chose the box.
      const available = !lockerBoxes?.length || !sl.box_type_name || lockerBoxes.includes(sl.box_type_name);
      if (!fits || !available) return null;
      return {
        serviceCode: sl.code,
        serviceName: sl.name ?? sl.code,
        boxName: sl.box_type_name ?? null,
        costCents: cost,
        estimate: pudoEstimate(sl.delivery_date_to ?? sl.delivery_date_from),
      } satisfies PudoPrice;
    })
    .filter((x) => x !== null);
  return options.sort((a, b) => a.costCents - b.costCents)[0] ?? null;
}

const ZONES: Record<string, string> = {
  "Eastern Cape": "EC",
  "Free State": "FS",
  Gauteng: "GP",
  "KwaZulu-Natal": "KZN",
  Limpopo: "LP",
  Mpumalanga: "MP",
  "North West": "NW",
  "Northern Cape": "NC",
  "Western Cape": "WC",
};

function pudoAddress(a: Address) {
  const street = [a.line1, a.line2].filter(Boolean).join(", ");
  return {
    type: a.company ? "business" : "residential",
    ...(a.company ? { company: a.company } : {}),
    street_address: street,
    local_area: a.suburb || a.city,
    city: a.city,
    code: a.postalCode,
    zone: ZONES[a.province] ?? a.province,
    country: "South Africa",
    entered_address: [street, a.suburb, a.city, a.postalCode, "South Africa"].filter(Boolean).join(", "),
  };
}

/** "082 123 4567" to "+27821234567", as Pudo sends the collection PIN by SMS. */
export function pudoMobile(phone: string): string {
  const digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.startsWith("27")) return `+${digits}`;
  if (digits.startsWith("0")) return `+27${digits.slice(1)}`;
  return digits;
}

/** The store address a courier collects from, or null until Store profile has it. */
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

type Origin = { kind: "collect"; address: Address } | { kind: "dropoff"; lockerId: string };

async function originFor(db: DbOrTx, setting: PudoSetting): Promise<Origin | null> {
  if (setting.origin === "dropoff")
    return setting.originLockerId ? { kind: "dropoff", lockerId: setting.originLockerId } : null;
  const from = senderAddress(await getSetting(db, "store.profile"));
  return from ? { kind: "collect", address: from } : null;
}

const originBody = (o: Origin) =>
  o.kind === "dropoff" ? { terminal_id: o.lockerId } : pudoAddress(o.address);

export type PudoQuote = { kind: "price"; price: PudoPrice } | { kind: "unavailable"; reason: string };

const parcelBody = (p: Parcel) => ({
  submitted_length_cm: Math.max(1, Math.round(p.lengthMm / 10)),
  submitted_width_cm: Math.max(1, Math.round(p.widthMm / 10)),
  submitted_height_cm: Math.max(1, Math.round(p.heightMm / 10)),
  submitted_weight_kg: Math.max(0.1, Math.round(p.weightGrams / 100) / 10),
  ...(p.description ? { parcel_description: p.description } : {}),
});

/** POST /rates. Throws when Pudo cannot be reached or refuses, so the caller can fall back. */
async function fetchRates(
  db: DbOrTx,
  creds: IntegrationCredentials,
  req: { from: object; to: object; parcels: Parcel[]; correlationId: string },
): Promise<ApiRate[]> {
  const res = await callApi<{ rates?: ApiRate[] | null; message?: string }>(db, {
    integration: "pudo",
    operation: "rates",
    method: "POST",
    url: api(creds, "/rates"),
    headers: auth(creds),
    body: {
      collection_address: req.from,
      delivery_address: req.to,
      parcels: req.parcels.map(parcelBody),
      opt_in_rates: [],
      opt_in_time_based_rates: [],
    },
    timeoutMs: 8_000,
    correlationId: req.correlationId,
  });
  if (!res.ok) {
    await markIntegrationResult(db, "pudo", `Rates HTTP ${res.status}`);
    throw new Error(`Pudo rates HTTP ${res.status}`);
  }
  await markIntegrationResult(db, "pudo", null);
  return res.data?.rates ?? [];
}

/**
 * Pudo's own price (before markup) for parcels to a locker. Throws when Pudo cannot be reached, so
 * the checkout can fall back to the flat rate; "unavailable" when the order does not go in a locker.
 */
export async function quotePudo(
  db: DbOrTx,
  creds: IntegrationCredentials,
  setting: PudoSetting,
  req: { lockerId: string; parcels: Parcel[]; correlationId: string },
): Promise<PudoQuote> {
  if (req.parcels.length !== 1)
    return {
      kind: "unavailable",
      reason: "This order needs more than one box, so it cannot go in a locker.",
    };
  const origin = await originFor(db, setting);
  if (!origin) throw new Error("Pudo origin is not set up");
  const locker = await findLocker(db, req.lockerId);
  if (!locker)
    return { kind: "unavailable", reason: "We could not find that locker. Please choose it again." };
  const parcel = req.parcels[0]!;
  const rates = await fetchRates(db, creds, {
    from: originBody(origin),
    to: { terminal_id: locker.code },
    parcels: req.parcels,
    correlationId: req.correlationId,
  });
  const price = choosePudoRate(
    rates,
    parcel,
    locker.boxes.map((b) => b.name),
  );
  return price
    ? { kind: "price", price }
    : { kind: "unavailable", reason: "This order is too big for a locker." };
}

/**
 * Prices to a door. From the store address Pudo prices by service level (overnight, economy...),
 * so every level is offered, cheapest first, up to three. From a locker Pudo prices by box, as for
 * a locker, so the order must fit one box.
 */
export function doorPrices(rates: ApiRate[], parcels: Parcel[]): PudoPrice[] {
  const boxed = rates.some((r) => r.service_level?.dimensions || r.service_level?.box_type_name);
  if (boxed) {
    const one = parcels.length === 1 ? choosePudoRate(rates, parcels[0]!) : null;
    return one ? [one] : [];
  }
  const byCode = new Map<string, PudoPrice>();
  for (const r of rates) {
    const sl = r.service_level ?? {};
    const cost = randToCents(r.rate);
    if (!sl.code || cost === null) continue;
    const prev = byCode.get(sl.code);
    if (prev && prev.costCents <= cost) continue;
    byCode.set(sl.code, {
      serviceCode: sl.code,
      serviceName: sl.name ?? sl.code,
      boxName: null,
      costCents: cost,
      estimate: pudoEstimate(sl.delivery_date_to ?? sl.delivery_date_from),
    });
  }
  return [...byCode.values()].sort((a, b) => a.costCents - b.costCents).slice(0, 3);
}

/** Pudo's own prices (before markup) to the customer's address. Throws when Pudo cannot be reached. */
export async function quotePudoDoor(
  db: DbOrTx,
  creds: IntegrationCredentials,
  setting: PudoSetting,
  req: { address: Address; parcels: Parcel[]; correlationId: string },
): Promise<PudoPrice[]> {
  if (!req.parcels.length) return [];
  const origin = await originFor(db, setting);
  if (!origin) throw new Error("Pudo origin is not set up");
  const rates = await fetchRates(db, creds, {
    from: originBody(origin),
    to: pudoAddress(req.address),
    parcels: req.parcels,
    correlationId: req.correlationId,
  });
  return doorPrices(rates, req.parcels);
}

export const DOOR_NAME = "Pudo to your door";

const doorRateName = (p: PudoPrice, count: number) =>
  count > 1 ? `${DOOR_NAME}, ${p.serviceName}` : DOOR_NAME;

const RATE_CACHE_MS = 10 * 60_000;

/**
 * The checkout's Pudo option: Pudo's live price with the store's markup. Null when Pudo is not set
 * up in Integrations (the checkout then uses the flat Pudo rate). Pudo's price is reused for ten
 * minutes for the same box and locker; the markup is applied afterwards so a change to it shows at
 * once.
 */
export async function pudoCheckoutRate(
  db: DbOrTx,
  req: { lockerId: string; parcels: Parcel[]; correlationId: string },
): Promise<{ kind: "rate"; rate: Rate } | { kind: "unavailable"; reason: string } | null> {
  const creds = await getIntegrationCredentials(db, "pudo");
  if (!creds?.config.apiKey) return null;
  const setting = await getSetting(db, "shipping.pudo");
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([creds.mode, setting.origin, setting.originLockerId, req.lockerId, req.parcels]))
    .digest("base64url");
  const quote = await viaCache(db, `rates:pudo:${fingerprint}`, [], RATE_CACHE_MS, () =>
    quotePudo(db, creds, setting, req),
  );
  if (quote.kind === "unavailable") return quote;
  const { price } = quote;
  return {
    kind: "rate",
    rate: {
      method: "pudo",
      serviceCode: price.serviceCode,
      serviceName: "Pudo locker",
      amountCents: applyMarkup(price.costCents, setting),
      costCents: price.costCents,
      estimate: price.estimate,
    },
  };
}

/**
 * The checkout's Pudo to your door options: Pudo's live prices to the address the customer typed,
 * with the store's markup. Null when Pudo is not set up in Integrations (the checkout then uses the
 * flat door rate); an empty list when Pudo has no price for that address.
 */
export async function pudoDoorCheckoutRates(
  db: DbOrTx,
  req: { address: Address; parcels: Parcel[]; correlationId: string },
): Promise<Rate[] | null> {
  const creds = await getIntegrationCredentials(db, "pudo");
  if (!creds?.config.apiKey) return null;
  const setting = await getSetting(db, "shipping.pudo");
  if (!setting.enabled) return null;
  const a = req.address;
  const where = [
    a.company ?? "",
    a.line1,
    a.line2 ?? "",
    a.suburb ?? "",
    a.city,
    a.province,
    a.postalCode,
  ].map((s) => s.trim().toLowerCase());
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([creds.mode, setting.origin, setting.originLockerId, where, req.parcels]))
    .digest("base64url");
  const prices = await viaCache(db, `rates:pudo_door:${fingerprint}`, [], RATE_CACHE_MS, () =>
    quotePudoDoor(db, creds, setting, req),
  );
  return prices.map((p) => ({
    method: "pudo_door" as const,
    serviceCode: p.serviceCode,
    serviceName: doorRateName(p, prices.length),
    amountCents: applyMarkup(p.costCents, setting),
    costCents: p.costCents,
    estimate: p.estimate,
  }));
}

/** What Pudo would charge to send an order now. For the admin, before booking. */
export async function pudoQuoteForOrder(db: DbOrTx, orderId: string, lockerId: string): Promise<PudoQuote> {
  const creds = await credsOrThrow(db);
  const setting = await getSetting(db, "shipping.pudo");
  const parcels = await parcelsForOrder(db, orderId);
  return quotePudo(db, creds, setting, { lockerId, parcels, correlationId: orderId });
}

/** Pudo's price now for the service the customer chose (or the cheapest), to their address. */
export async function pudoDoorQuoteForOrder(db: DbOrTx, orderId: string): Promise<PudoQuote> {
  const creds = await credsOrThrow(db);
  const setting = await getSetting(db, "shipping.pudo");
  const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (!order?.shippingAddress) return { kind: "unavailable", reason: "This order has no delivery address." };
  const parcels = await parcelsForOrder(db, orderId);
  const prices = await quotePudoDoor(db, creds, setting, {
    address: order.shippingAddress,
    parcels,
    correlationId: order.number,
  });
  return pickDoorPrice(prices, order.delivery?.serviceCode);
}

function pickDoorPrice(prices: PudoPrice[], wanted: string | undefined): PudoQuote {
  const price = prices.find((p) => p.serviceCode === wanted) ?? prices[0];
  return price
    ? { kind: "price", price }
    : { kind: "unavailable", reason: "Pudo has no door delivery price for this address and parcel." };
}

// ---------------------------------------------------------------------------------------------
// Bookings

interface ApiShipment {
  id?: number | string;
  status?: string;
  rate?: number | string;
  service_level_code?: string;
  custom_tracking_reference?: string;
  short_tracking_reference?: string;
  customer_reference?: string | null;
  pincode?: string;
  message?: string;
  errors?: Record<string, string[]>;
}

const shipmentRef = (s: ApiShipment) => s.custom_tracking_reference ?? s.short_tracking_reference ?? null;

async function credsOrThrow(db: DbOrTx) {
  const creds = await getStoredCredentials(db, "pudo");
  if (!creds?.config.apiKey) throw new OrderError("Set up Pudo in Integrations first.");
  return creds;
}

function apiError(res: { status: number; data: unknown; text: string }) {
  const d = (res.data ?? {}) as ApiShipment;
  const first = d.errors ? Object.values(d.errors).flat()[0] : undefined;
  return first ?? d.message ?? (res.text ? res.text.slice(0, 200) : `HTTP ${res.status}`);
}

/** A booking already made for this order (a timeout after Pudo said yes). Exact reference only. */
async function findExistingBooking(
  db: DbOrTx,
  creds: IntegrationCredentials,
  orderNumber: string,
): Promise<ApiShipment | null> {
  const filter = encodeURIComponent(JSON.stringify({ customer_reference: orderNumber }));
  const res = await callApi<ApiShipment[] | { data?: ApiShipment[] }>(db, {
    integration: "pudo",
    operation: "find_shipment",
    method: "GET",
    url: api(creds, `/shipments?filter=${filter}`),
    headers: auth(creds),
    timeoutMs: 15_000,
  }).catch(() => null);
  if (!res?.ok) return null;
  const list = Array.isArray(res.data) ? res.data : (res.data?.data ?? []);
  return (
    list.find(
      (s) =>
        s.id &&
        s.customer_reference === orderNumber &&
        !String(s.status ?? "")
          .toLowerCase()
          .includes("cancel"),
    ) ?? null
  );
}

/**
 * Book Pudo for an order, to the customer's locker or door, at Pudo's price now. Three steps: claim
 * the order with a placeholder (committed), call Pudo outside any transaction, then record the
 * result, so a double click or a crash never books twice.
 */
export async function bookPudo(db: Db, actor: Actor, orderId: string) {
  const { order, placeholderId, parcels } = await db.transaction(async (tx) => {
    const order = await lockShippableOrder(tx, orderId);
    const m = order.delivery?.method;
    if (!(m === "pudo" && order.delivery?.locker) && !(m === "pudo_door" && order.shippingAddress))
      throw new OrderError("This order is not for Pudo.");
    await credsOrThrow(tx);
    const parcels = await parcelsForOrder(tx, orderId);
    const [row] = await tx
      .insert(schema.shipments)
      .values({ orderId, provider: "pudo", serviceCode: "", status: "booked", parcels })
      .returning({ id: schema.shipments.id });
    return { order, placeholderId: row!.id, parcels };
  });
  const locker = order.delivery!.method === "pudo" ? order.delivery!.locker! : null;

  const release = (reason: string) =>
    db.transaction(async (tx) => {
      await tx.delete(schema.shipments).where(eq(schema.shipments.id, placeholderId));
      await tx.insert(schema.orderEvents).values({
        orderId,
        type: "booking_failed",
        message: `Pudo booking failed: ${reason}`,
        actorEmail: actor.email,
      });
    });

  try {
    const creds = await credsOrThrow(db);
    const [setting, profile, booking] = await Promise.all([
      getSetting(db, "shipping.pudo"),
      getSetting(db, "store.profile"),
      getSetting(db, "shipping.booking"),
    ]);
    const origin = await originFor(db, setting);
    if (!origin)
      throw new OrderError(
        setting.origin === "dropoff"
          ? "Enter your drop-off locker code in Business rules, Pudo."
          : "Fill in the store address in Settings > Store profile first.",
      );
    const to = order.shippingAddress;
    let created = await findExistingBooking(db, creds, order.number);
    let serviceCode = created?.service_level_code ?? "";
    if (!created) {
      const quote = locker
        ? await quotePudo(db, creds, setting, { lockerId: locker.id, parcels, correlationId: order.number })
        : pickDoorPrice(
            await quotePudoDoor(db, creds, setting, { address: to!, parcels, correlationId: order.number }),
            order.delivery?.serviceCode,
          );
      if (quote.kind === "unavailable") throw new OrderError(quote.reason);
      serviceCode = quote.price.serviceCode;
      const now = new Date().toISOString();
      const res = await callApi<ApiShipment>(db, {
        integration: "pudo",
        operation: "create_shipment",
        method: "POST",
        url: api(creds, "/shipments"),
        headers: auth(creds),
        body: {
          collection_address: originBody(origin),
          collection_contact: contactFor(profile),
          delivery_address: locker ? { terminal_id: locker.id } : pudoAddress(to!),
          delivery_contact: {
            name: `${order.firstName} ${order.lastName}`.trim(),
            email: order.email,
            mobile_number: pudoMobile(to?.phone ?? order.phone),
          },
          service_level_code: serviceCode,
          customer_reference: order.number,
          special_instructions_collection: [`Order ${order.number}`, booking.collectionInstructions.trim()]
            .filter(Boolean)
            .join(". "),
          opt_in_rates: [],
          opt_in_time_based_rates: [],
          collection_min_date: now,
          delivery_min_date: now,
        },
        timeoutMs: BOOKING_TIMEOUT_MS,
        correlationId: order.number,
      });
      if (!res.ok || !res.data?.id) {
        const why = apiError(res);
        await markIntegrationResult(db, "pudo", `Booking failed: ${why}`);
        throw new OrderError(`Pudo did not book this: ${why}`);
      }
      created = res.data;
    }
    await markIntegrationResult(db, "pudo", null);
    const booked = created;
    return await db.transaction(async (tx) => {
      const [o] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for("update");
      return recordShipment(
        tx,
        actor,
        o!,
        {
          provider: "pudo",
          serviceCode: booked.service_level_code ?? serviceCode,
          serviceName: locker ? `Pudo locker, ${locker.name}` : DOOR_NAME,
          providerShipmentId: String(booked.id),
          trackingReference: shipmentRef(booked),
          quotedCents: order.shippingCents,
          chargedCents: randToCents(booked.rate),
          parcels,
          raw: {
            id: booked.id,
            status: booked.status,
            origin: origin.kind,
            ...(origin.kind === "dropoff" ? { dropoffLocker: origin.lockerId } : {}),
            ...(booked.pincode ? { pincode: booked.pincode } : {}),
          },
        },
        placeholderId,
      );
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await release(message).catch((e) => logger.error({ err: e }, "could not release booking placeholder"));
    throw err instanceof OrderError ? err : new OrderError(`Booking did not go through: ${message}`);
  }
}

function contactFor(p: StoreProfile) {
  return {
    name: p.name,
    mobile_number: pudoMobile(p.supportPhone),
    ...(p.supportEmail ? { email: p.supportEmail } : {}),
  };
}

/** A fresh signed link to the waybill (A4) or the sticker label. Opened by the admin's browser. */
export async function pudoLabelUrl(
  db: DbOrTx,
  shipmentId: string,
  kind: "waybill" | "sticker" = "waybill",
): Promise<string> {
  const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipmentId));
  if (!s?.providerShipmentId || s.provider !== "pudo")
    throw new OrderError("This shipment has no Pudo label.");
  const creds = await credsOrThrow(db);
  const res = await callApi<{ url?: string } | string>(db, {
    integration: "pudo",
    operation: kind,
    method: "GET",
    url: `${host(creds)}/generate/${kind}/${encodeURIComponent(s.providerShipmentId)}?api_key=${encodeURIComponent(creds.config.apiKey!)}`,
  });
  const url = typeof res.data === "string" ? res.data.trim().replace(/^"|"$/g, "") : (res.data?.url ?? "");
  if (!res.ok || !/^https:\/\//.test(url))
    throw new OrderError("Pudo did not return a label. Try again in a minute.");
  return url;
}

/** Cancel with Pudo, then here. Only before the parcel is dropped off or collected. */
export async function cancelPudo(db: Db, actor: Actor, shipmentId: string, reason: string) {
  const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipmentId));
  if (!s) throw new OrderError("Shipment not found");
  if (s.provider === "pudo" && s.providerShipmentId && s.status !== "cancelled") {
    if (s.status !== "booked") throw new OrderError("Pudo already has this parcel. Contact Pudo to stop it.");
    const creds = await credsOrThrow(db);
    const res = await callApi<ApiShipment>(db, {
      integration: "pudo",
      operation: "cancel_shipment",
      method: "PUT",
      url: api(creds, `/shipments/${encodeURIComponent(s.providerShipmentId)}`),
      headers: auth(creds),
      body: { status: "cancelled", metaData: { tracking_info: { message: reason.slice(0, 200) } } },
    });
    if (!res.ok) throw new OrderError(`Pudo did not cancel it: ${apiError(res)}`);
  }
  await db.transaction((tx) => cancelShipmentRecord(tx, actor, shipmentId, reason));
}

// ---------------------------------------------------------------------------------------------
// Tracking

interface ApiTrackingEvent {
  date?: string;
  status?: string;
  message?: string | null;
  location?: string | null;
}

/** Pudo's event times have no zone ("2024-07-19 11:02:25.210062"); they are UTC. */
function pudoTime(raw: string | undefined): Date {
  if (!raw) return new Date(Number.NaN);
  const s = raw.trim().replace(" ", "T");
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
}

export function parsePudoEvents(events: ApiTrackingEvent[] | undefined): TrackingEvent[] {
  return (events ?? []).map((e) => ({
    status: e.status ?? "",
    message: e.message || (e.status ?? "").replace(/[-_]+/g, " "),
    location: e.location ?? "",
    occurredAt: pudoTime(e.date),
  }));
}

/** Ask Pudo where a parcel is and apply it. */
export async function trackPudo(db: DbOrTx, shipmentId: string) {
  const [s] = await db.select().from(schema.shipments).where(eq(schema.shipments.id, shipmentId));
  if (!s?.providerShipmentId || s.provider !== "pudo") return null;
  const creds = await getStoredCredentials(db, "pudo");
  if (!creds?.config.apiKey) return null;
  const res = await callApi<{ status?: string | false; tracking_events?: ApiTrackingEvent[] }>(db, {
    integration: "pudo",
    operation: "tracking",
    method: "GET",
    url: api(
      creds,
      `/tracking/shipments?include_parcels=false&id=${encodeURIComponent(s.providerShipmentId)}`,
    ),
    headers: auth(creds),
  });
  if (!res.ok || !res.data) {
    await db
      .update(schema.shipments)
      .set({ lastTrackedAt: new Date() })
      .where(eq(schema.shipments.id, shipmentId));
    return null;
  }
  return applyTracking(db, shipmentId, {
    status: typeof res.data.status === "string" ? res.data.status : null,
    events: parsePudoEvents(res.data.tracking_events),
  });
}

/** Job: check every open Pudo shipment that has not been checked recently. */
export async function trackOpenPudoShipments(db: Db, now = new Date()): Promise<number> {
  const booking = await getSetting(db, "shipping.booking");
  const due = new Date(now.getTime() - booking.trackEveryMinutes * 60_000);
  const open = await db
    .select({ id: schema.shipments.id })
    .from(schema.shipments)
    .where(
      and(
        eq(schema.shipments.provider, "pudo"),
        // Parcels booked by hand in the Pudo portal have no Pudo id to look up.
        isNotNull(schema.shipments.providerShipmentId),
        notInArray(schema.shipments.status, ["delivered", "cancelled"]),
        or(isNull(schema.shipments.lastTrackedAt), lt(schema.shipments.lastTrackedAt, due)),
      ),
    )
    .limit(100);
  let checked = 0;
  for (const s of open) {
    try {
      await db.transaction((tx) => trackPudo(tx, s.id));
      checked++;
    } catch (err) {
      logger.warn({ err, shipmentId: s.id }, "pudo tracking check failed");
    }
  }
  return checked;
}
