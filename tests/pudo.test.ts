import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { saveIntegration } from "@/server/integrations/service";
import { createOrderFromCart } from "@/server/orders/create";
import { markOrderPaid } from "@/server/orders/lifecycle";
import { updateSetting } from "@/server/settings/service";
import { getDeliveryChoices, getDeliveryOptions } from "@/server/shipping/options";
import {
  applyMarkup,
  bookPudo,
  cancelPudo,
  choosePudoRate,
  doorPrices,
  pudoEstimate,
  pudoLabelUrl,
  pudoMobile,
  rankLockers,
  summariseHours,
  tidyAddress,
  toLocker,
  trackOpenPudoShipments,
} from "@/server/shipping/pudo";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { actor, randomKey, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;

beforeAll(() => {
  process.env.APP_ENCRYPTION_KEY = randomKey();
  process.env.APP_URL = "https://shop.example";
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
  resetEnvCache();
  resetKeyringCache();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const address = {
  firstName: "Lerato",
  lastName: "Nkosi",
  phone: "083 111 2222",
  line1: "8 Hope Road",
  suburb: "Hatfield",
  city: "Pretoria",
  province: "Gauteng" as const,
  postalCode: "0083",
};

const hours = [
  ...["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day) => ({
    day,
    open_time: "08:00:00",
    close_time: "17:00:00",
  })),
  { day: "Saturday", open_time: "08:00:00", close_time: "13:00:00" },
  { day: "Sunday", open_time: "08:00:00", close_time: "13:00:00" },
  { day: " Public Holidays", open_time: "08:00:00", close_time: "13:00:00" },
];
const box = (name: string, width: number, height: number, weight: number) => ({
  name,
  width,
  height,
  length: 60,
  weight,
});
const ALL_BOXES = [
  box("V4-XS", 17, 8, 2),
  box("V4-S", 41, 8, 5),
  box("V4-M", 41, 19, 10),
  box("V4-L", 41, 41, 15),
  box("V4-XL", 41, 69, 20),
];
/** As GET /lockers-data returns them. */
const lockers = [
  {
    code: "CG54",
    name: "Sasol Rivonia Uplifted",
    latitude: "-26.049703",
    longitude: "28.059084",
    openinghours: hours,
    address: "375 Rivonia Rd, Rivonia, Sandton, 2191, South Africa",
    type: { id: 2, name: "Locker" },
    place: { placeNumber: "", town: "Sandton", postalCode: "2191" },
    lstTypesBoxes: ALL_BOXES,
  },
  {
    code: "CG10",
    name: "Engen Hatfield",
    latitude: "-25.7487",
    longitude: "28.2380",
    openinghours: hours,
    address: "1 Burnett St, Hatfield, Pretoria, 0083, South Africa",
    type: { id: 2, name: "Locker" },
    place: { placeNumber: "", town: "Pretoria", postalCode: "0083" },
    lstTypesBoxes: [box("V4-XS", 17, 8, 2)],
  },
  {
    code: "CG77",
    name: "Hatfield Plaza",
    latitude: "-25.7520",
    longitude: "28.2370",
    openinghours: hours,
    address: "1122 Burnett St, Hatfield, Pretoria, 0083, South Africa",
    type: { id: 2, name: "Locker" },
    place: { placeNumber: "", town: "Pretoria", postalCode: "0083" },
    lstTypesBoxes: ALL_BOXES,
  },
];

const rate = (
  code: string,
  boxName: string,
  rand: string,
  width: number,
  height: number,
  weight: number,
) => ({
  rate: rand,
  rate_excluding_vat: Number(rand) / 1.15,
  service_level: {
    code,
    name: code,
    delivery_date_from: "08 Dec, 2026 08:00 AM",
    delivery_date_to: "10 Dec, 2026 08:00 AM",
    box_type_name: boxName,
    dimensions: { width, height, length: 60, weight },
  },
});
/** As POST /rates returns them: one rate per box size. */
const rates = {
  rates: [
    rate("D2LXS - ECO", "V4-XS", "68.75", 17, 8, 2),
    rate("D2LS - ECO", "V4-S", "82.50", 41, 8, 5),
    rate("D2LM - ECO", "V4-M", "99.00", 41, 19, 10),
  ],
  service_days: { collection_service_days: [], delivery_service_days: [] },
};

/** To a door from the store address, Pudo prices by service level, with no box. */
const doorRate = (code: string, name: string, rand: string, by: string) => ({
  rate: rand,
  rate_excluding_vat: Number(rand) / 1.15,
  service_level: { code, name, delivery_date_from: by, delivery_date_to: by },
});
const doorRates = {
  rates: [
    doorRate("OVN", "Overnight", "120.00", "09 Dec, 2026 05:00 PM"),
    doorRate("ECO", "Economy", "95.00", "11 Dec, 2026 05:00 PM"),
  ],
};

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | undefined;
}

/** A pretend Pudo API. Override a route to make it fail or answer differently. */
function pudoApi(fetchMock: ReturnType<typeof vi.spyOn>, routes: Record<string, () => Response> = {}) {
  const calls: Call[] = [];
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({
      url,
      method,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const path = new URL(url).pathname;
    const route = `${method} ${path}`;
    for (const [k, fn] of Object.entries(routes)) if (route.startsWith(k)) return fn();
    if (route === "GET /api/v1/lockers-data") return json(lockers);
    if (route === "POST /api/v1/rates") {
      const to = calls.at(-1)!.body?.delivery_address as { terminal_id?: string } | undefined;
      return json(to?.terminal_id ? rates : doorRates);
    }
    if (route === "GET /api/v1/shipments") return json([]);
    if (route === "POST /api/v1/shipments")
      return json({
        id: 6870624,
        status: "deposit-pending",
        rate: 82.5,
        service_level_code: "D2LS - ECO",
        custom_tracking_reference: "TCGD000501",
      });
    return json({ message: `No route ${route}` }, 404);
  });
  return calls;
}

async function setupStore(pudo: Partial<Record<string, unknown>> = {}) {
  await updateSetting(db, actor, "store.profile", {
    name: "Born Again Collective",
    tagline: "",
    supportEmail: "hello@bac.example",
    supportPhone: "0820000000",
    whatsappNumber: "",
    addressLine1: "1 Studio Lane",
    addressLine2: "",
    city: "Johannesburg",
    province: "Gauteng",
    postalCode: "2196",
  });
  await updateSetting(db, actor, "store.eft_bank_details", {
    accountHolder: "BAC",
    bank: "FNB",
    accountNumber: "62000000000",
    branchCode: "250655",
    accountType: "Cheque",
  });
  await saveIntegration(db, actor, "pudo", {
    enabled: true,
    mode: "sandbox",
    publicConfig: {},
    secrets: { apiKey: "pudo_key_123" },
  });
  await updateSetting(db, actor, "shipping.pudo", {
    enabled: true,
    finderUrl: "",
    origin: "collect",
    originLockerId: "",
    markupPercent: 20,
    markupFlatCents: 1_000,
    roundUpToCents: 500,
    ...pudo,
  });
}

const locker = { id: "CG54", name: "Sasol Rivonia Uplifted", address: lockers[0]!.address };

async function cartWith(units: number, over: Record<string, unknown> = {}) {
  const tee = await makeTee(db, over, 50);
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: units });
  return { cartId, cart: (await loadCart(db, cartId))! };
}

async function paidPudoOrder(fetchMock: ReturnType<typeof vi.spyOn>) {
  pudoApi(fetchMock);
  const { cartId, cart } = await cartWith(1);
  const option = (
    await getDeliveryOptions(db, cart, address, { lockerId: locker.id, lockerName: locker.name })
  ).find((o) => o.method === "pudo")!;
  const order = await db.transaction((tx) =>
    createOrderFromCart(tx, cartId, {
      email: "lerato@example.com",
      phone: "0831112222",
      firstName: "Lerato",
      lastName: "Nkosi",
      address,
      quoteId: option.quoteId,
      locker,
      paymentMethod: "eft",
      acceptTerms: true,
    }),
  );
  await db.transaction((tx) =>
    markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
  );
  return order;
}

describe("pudo pricing rules", () => {
  it("adds the percentage, then the fixed amount, then rounds up", () => {
    expect(applyMarkup(8_250, { markupPercent: 0, markupFlatCents: 0, roundUpToCents: 0 })).toBe(8_250);
    expect(applyMarkup(8_250, { markupPercent: 20, markupFlatCents: 0, roundUpToCents: 0 })).toBe(9_900);
    expect(applyMarkup(8_250, { markupPercent: 20, markupFlatCents: 1_000, roundUpToCents: 0 })).toBe(10_900);
    expect(applyMarkup(8_250, { markupPercent: 20, markupFlatCents: 1_000, roundUpToCents: 500 })).toBe(
      11_000,
    );
    // Already on the step: not pushed to the next one.
    expect(applyMarkup(10_000, { markupPercent: 0, markupFlatCents: 0, roundUpToCents: 500 })).toBe(10_000);
    // Integer cents, no float drift.
    expect(applyMarkup(6_875, { markupPercent: 15, markupFlatCents: 0, roundUpToCents: 0 })).toBe(7_906);
  });

  it("charges for the cheapest box the parcel fits, at a locker that has that size", () => {
    const tee = { lengthMm: 300, widthMm: 250, heightMm: 30, weightGrams: 300 };
    expect(choosePudoRate(rates.rates, tee)).toMatchObject({
      serviceCode: "D2LS - ECO",
      boxName: "V4-S",
      costCents: 8_250,
      estimate: "Arrives by Thu, 10 Dec",
    });
    const flat = { lengthMm: 200, widthMm: 150, heightMm: 20, weightGrams: 300 };
    expect(choosePudoRate(rates.rates, flat)?.boxName).toBe("V4-XS");
    // The XS is cheaper but this locker has only medium boxes.
    expect(choosePudoRate(rates.rates, flat, ["V4-M"])?.boxName).toBe("V4-M");
    expect(choosePudoRate(rates.rates, { ...tee, weightGrams: 12_000 })).toBeNull();
    expect(choosePudoRate(rates.rates, tee, ["V4-XS"])).toBeNull();
  });

  it("offers each door service level once, cheapest first", () => {
    const tee = { lengthMm: 300, widthMm: 250, heightMm: 30, weightGrams: 300 };
    const prices = doorPrices(
      [...doorRates.rates, doorRate("ECO", "Economy", "99.00", "11 Dec, 2026 05:00 PM")],
      [tee, tee],
    );
    expect(prices).toEqual([
      expect.objectContaining({
        serviceCode: "ECO",
        serviceName: "Economy",
        costCents: 9_500,
        boxName: null,
      }),
      expect.objectContaining({ serviceCode: "OVN", costCents: 12_000, estimate: "Arrives by Wed, 09 Dec" }),
    ]);
    // From a locker Pudo prices by box: one box, and only for a single parcel.
    expect(doorPrices(rates.rates, [tee])).toEqual([expect.objectContaining({ boxName: "V4-S" })]);
    expect(doorPrices(rates.rates, [tee, tee])).toEqual([]);
  });

  it("drops the parts Pudo repeats in a locker address", () => {
    expect(tidyAddress("1 Burnett St, Hatfield, Pretoria, Hatfield, Pretoria,  0083")).toBe(
      "1 Burnett St, Hatfield, Pretoria, 0083",
    );
    expect(toLocker({ ...lockers[1]!, address: "1 Burnett St, Hatfield, hatfield, 0083" })!.address).toBe(
      "1 Burnett St, Hatfield, 0083",
    );
  });

  it("reads Pudo's lockers, hours and phone numbers", () => {
    const l = toLocker(lockers[0]!)!;
    expect(l).toMatchObject({ code: "CG54", town: "Sandton", postalCode: "2191", lat: -26.049703 });
    expect(l.boxes.map((b) => b.name)).toContain("V4-XL");
    expect(summariseHours(hours)).toBe("Mon-Fri 08:00-17:00, Sat-Sun 08:00-13:00");
    expect(pudoMobile("083 111 2222")).toBe("+27831112222");
    expect(pudoMobile("+27 83 111 2222")).toBe("+27831112222");
    expect(pudoMobile("27831112222")).toBe("+27831112222");
    expect(pudoEstimate("not a date")).toBeUndefined();
  });

  it("finds lockers by name, area or postal code, and nearest first", () => {
    const all = lockers.map((l) => toLocker(l)!);
    // A name that starts with the words comes first.
    expect(rankLockers(all, { query: "hatfield" }).map((l) => l.code)).toEqual(["CG77", "CG10"]);
    expect(rankLockers(all, { query: "cg54" })[0]?.code).toBe("CG54");
    expect(rankLockers(all, { query: "0083" }).map((l) => l.code)).toEqual(["CG10", "CG77"]);
    expect(rankLockers(all, { query: "rivonia sandton" }).map((l) => l.code)).toEqual(["CG54"]);
    expect(rankLockers(all, { query: "" })).toEqual([]);
    // Standing at Hatfield Plaza.
    const near = rankLockers(all, { lat: -25.752, lng: 28.237 });
    expect(near.map((l) => l.code)).toEqual(["CG77", "CG10", "CG54"]);
    expect(near[0]!.distanceKm).toBe(0);
    expect(near[2]!.distanceKm).toBeGreaterThan(30);
  });
});

describe("pudo at checkout", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
    await setupStore();
    fetchMock = vi.spyOn(globalThis, "fetch");
  });
  afterEach(() => fetchMock.mockRestore());

  it("offers Pudo's live price with the store's markup and keeps Pudo's cost on the quote", async () => {
    const calls = pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const options = await getDeliveryOptions(db, cart, address, {
      lockerId: "CG54",
      lockerName: locker.name,
    });
    const pudo = options.find((o) => o.method === "pudo")!;
    // R82.50 + 20% = R99.00, + R10 = R109.00, up to the next R5 = R110.00.
    expect(pudo).toMatchObject({
      serviceCode: "D2LS - ECO",
      serviceName: "Pudo locker",
      amountCents: 11_000,
      fallback: false,
      estimate: "Arrives by Thu, 10 Dec",
      detail: locker.name,
    });
    // The customer never sees Pudo's cost.
    expect(JSON.stringify(pudo)).not.toContain("8250");
    const [q] = await db.select().from(T.checkoutQuotes).where(eq(T.checkoutQuotes.id, pudo.quoteId));
    expect(q).toMatchObject({ amountCents: 11_000, costCents: 8_250 });

    const ratesCall = calls.find((c) => c.url.endsWith("/rates"))!;
    expect(ratesCall.url).toBe("https://sandbox.api-pudo.co.za/api/v1/rates");
    expect(ratesCall.headers.authorization).toBe("Bearer pudo_key_123");
    expect(ratesCall.body).toMatchObject({
      collection_address: { city: "Johannesburg", zone: "GP", code: "2196", country: "South Africa" },
      delivery_address: { terminal_id: "CG54" },
    });
  });

  it("asks from the drop-off locker when the store drops parcels off", async () => {
    await updateSetting(db, actor, "shipping.pudo", {
      enabled: true,
      finderUrl: "",
      origin: "dropoff",
      originLockerId: "CG77",
      markupPercent: 0,
      markupFlatCents: 0,
      roundUpToCents: 0,
    });
    const calls = pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const pudo = (await getDeliveryOptions(db, cart, address, { lockerId: "CG54" })).find(
      (o) => o.method === "pudo",
    )!;
    expect(pudo.amountCents).toBe(8_250);
    expect(calls.find((c) => c.url.endsWith("/rates"))!.body).toMatchObject({
      collection_address: { terminal_id: "CG77" },
    });
  });

  it("falls back to the flat Pudo rate when Pudo does not answer", async () => {
    pudoApi(fetchMock, { "POST /api/v1/rates": () => json({ message: "Server Error" }, 500) });
    const { cart } = await cartWith(1);
    const pudo = (await getDeliveryOptions(db, cart, address, { lockerId: "CG54" })).find(
      (o) => o.method === "pudo",
    )!;
    expect(pudo).toMatchObject({ amountCents: 6_500, fallback: true, serviceCode: "pudo-flat" });
  });

  it("leaves Pudo out, with the reason, when the order does not fit a locker", async () => {
    pudoApi(fetchMock);
    const small = await cartWith(1);
    // Hatfield only has extra small boxes; a folded tee needs a small one.
    const atHatfield = await getDeliveryChoices(db, small.cart, address, { lockerId: "CG10" });
    expect(atHatfield.options.some((o) => o.method === "pudo")).toBe(false);
    expect(atHatfield.pudoUnavailable).toMatch(/too big/);

    const heavy = await cartWith(1, { weightGrams: 25_000, title: "Heavy Tee" });
    const options = await getDeliveryOptions(db, heavy.cart, address, { lockerId: "CG54" });
    expect(options.some((o) => o.method === "pudo")).toBe(false);
    expect(options.some((o) => o.method === "courier_guy")).toBe(true);
  });

  it("does not quote a locker that is not on Pudo's list", async () => {
    pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const { options, pudoUnavailable } = await getDeliveryChoices(db, cart, address, { lockerId: "NOPE1" });
    expect(options.some((o) => o.method === "pudo")).toBe(false);
    expect(pudoUnavailable).toMatch(/could not find/);
  });

  it("keeps the flat price, not a fallback, while Pudo is not set up in Integrations", async () => {
    await saveIntegration(db, actor, "pudo", { enabled: false, publicConfig: {}, secrets: {} });
    pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const pudo = (await getDeliveryOptions(db, cart, address, { lockerId: "engen rivonia" })).find(
      (o) => o.method === "pudo",
    )!;
    expect(pudo).toMatchObject({ amountCents: 6_500, fallback: false });
    expect(fetchMock.mock.calls.some((c: unknown[]) => String(c[0]).includes("pudo"))).toBe(false);
  });

  it("prices Pudo to the door live to the typed address, next to the courier", async () => {
    const calls = pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const options = await getDeliveryOptions(db, cart, address);
    const door = options.filter((o) => o.method === "pudo_door");
    // R95 + 20% = R114, + R10 = R124, up to R125. R120 becomes R155.
    expect(door).toEqual([
      expect.objectContaining({
        serviceCode: "ECO",
        serviceName: "Pudo to your door, Economy",
        amountCents: 12_500,
        fallback: false,
        estimate: "Arrives by Fri, 11 Dec",
      }),
      expect.objectContaining({
        serviceCode: "OVN",
        serviceName: "Pudo to your door, Overnight",
        amountCents: 15_500,
      }),
    ]);
    expect(options.some((o) => o.method === "courier_guy")).toBe(true);
    expect(options.some((o) => o.method === "pudo")).toBe(false);
    const [q] = await db.select().from(T.checkoutQuotes).where(eq(T.checkoutQuotes.id, door[0]!.quoteId));
    expect(q).toMatchObject({ method: "pudo_door", amountCents: 12_500, costCents: 9_500 });
    expect(calls.find((c) => c.url.endsWith("/rates"))!.body).toMatchObject({
      collection_address: { street_address: "1 Studio Lane", zone: "GP" },
      delivery_address: {
        street_address: "8 Hope Road",
        local_area: "Hatfield",
        city: "Pretoria",
        code: "0083",
        zone: "GP",
      },
    });

    // A different address is a different price: asked again, not taken from the cache.
    const before = calls.filter((c) => c.url.endsWith("/rates")).length;
    await getDeliveryOptions(db, cart, {
      ...address,
      line1: "20 Long St",
      city: "Cape Town",
      province: "Western Cape",
      postalCode: "8001",
    });
    const after = calls.filter((c) => c.url.endsWith("/rates"));
    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)!.body).toMatchObject({ delivery_address: { code: "8001", zone: "WC" } });
  });

  it("does not ask for door prices while the customer is choosing a locker", async () => {
    const calls = pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const options = await getDeliveryOptions(db, cart, address, { lockerId: "CG54" });
    expect(options.some((o) => o.method === "pudo_door")).toBe(false);
    const rateCalls = calls.filter((c) => c.url.endsWith("/rates"));
    expect(rateCalls).toHaveLength(1);
    expect(rateCalls[0]!.body).toMatchObject({ delivery_address: { terminal_id: "CG54" } });
  });

  it("leaves the door option out when it is switched off or Pudo does not answer", async () => {
    pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    await setupStore({ doorDelivery: false });
    expect((await getDeliveryOptions(db, cart, address)).some((o) => o.method === "pudo_door")).toBe(false);

    await setupStore({ doorDelivery: true });
    pudoApi(fetchMock, { "POST /api/v1/rates": () => json({ message: "Server Error" }, 500) });
    const options = await getDeliveryOptions(db, cart, { ...address, postalCode: "0084" });
    // No flat price for the door: a guessed price to an address could be far off.
    expect(options.some((o) => o.method === "pudo_door")).toBe(false);
    expect(options.some((o) => o.method === "courier_guy")).toBe(true);
  });

  it("counts Pudo to the door as Pudo for free delivery", async () => {
    await updateSetting(db, actor, "shipping.free_threshold", {
      enabled: true,
      thresholdCents: 100,
      methods: ["pudo"],
    });
    pudoApi(fetchMock);
    const { cart } = await cartWith(1);
    const door = (await getDeliveryOptions(db, cart, address)).find((o) => o.method === "pudo_door")!;
    expect(door).toMatchObject({ amountCents: 0, listAmountCents: 12_500 });
  });

  it("puts the Pudo price and cost on the order", async () => {
    const order = await paidPudoOrder(fetchMock);
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o!.shippingCents).toBe(11_000);
    expect(o!.delivery).toMatchObject({
      method: "pudo",
      serviceCode: "D2LS - ECO",
      amountCents: 11_000,
      costCents: 8_250,
      locker: { id: "CG54", name: locker.name },
    });
  });
});

describe("pudo bookings", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
    await setupStore();
    fetchMock = vi.spyOn(globalThis, "fetch");
  });
  afterEach(() => fetchMock.mockRestore());

  it("books the parcel to the customer's locker and records what Pudo charged", async () => {
    const order = await paidPudoOrder(fetchMock);
    const calls = pudoApi(fetchMock);
    const s = await bookPudo(db, actor, order.orderId);
    expect(s).toMatchObject({
      provider: "pudo",
      providerShipmentId: "6870624",
      trackingReference: "TCGD000501",
      serviceCode: "D2LS - ECO",
      quotedCents: 11_000,
      chargedCents: 8_250,
      status: "booked",
    });
    const create = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/shipments"))!;
    expect(create.body).toMatchObject({
      collection_address: { street_address: "1 Studio Lane", zone: "GP" },
      collection_contact: { name: "Born Again Collective", mobile_number: "+27820000000" },
      delivery_address: { terminal_id: "CG54" },
      delivery_contact: { name: "Lerato Nkosi", email: "lerato@example.com", mobile_number: "+27831112222" },
      service_level_code: "D2LS - ECO",
      customer_reference: order.number,
    });
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o!.status).toBe("shipped");
    const jobs = await db.select().from(T.jobs).where(eq(T.jobs.type, "notify.email"));
    expect(jobs.some((j) => (j.payload as { template?: string }).template === "order_shipped")).toBe(true);
  });

  it("books Pudo to the customer's door with the service they chose", async () => {
    pudoApi(fetchMock);
    const { cartId, cart } = await cartWith(1);
    const overnight = (await getDeliveryOptions(db, cart, address)).find(
      (o) => o.method === "pudo_door" && o.serviceCode === "OVN",
    )!;
    const order = await db.transaction((tx) =>
      createOrderFromCart(tx, cartId, {
        email: "lerato@example.com",
        phone: "0831112222",
        firstName: "Lerato",
        lastName: "Nkosi",
        address,
        quoteId: overnight.quoteId,
        paymentMethod: "eft",
        acceptTerms: true,
      }),
    );
    await db.transaction((tx) =>
      markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
    );
    const [placed] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(placed!.delivery).toMatchObject({ method: "pudo_door", serviceCode: "OVN", costCents: 12_000 });
    expect(placed!.delivery?.locker).toBeUndefined();

    const calls = pudoApi(fetchMock, {
      "POST /api/v1/shipments": () =>
        json({
          id: 6870700,
          status: "submitted",
          rate: "120.00",
          service_level_code: "OVN",
          custom_tracking_reference: "TCGD000700",
        }),
    });
    const s = await bookPudo(db, actor, order.orderId);
    expect(s).toMatchObject({
      provider: "pudo",
      serviceCode: "OVN",
      serviceName: "Pudo to your door",
      quotedCents: 15_500,
      chargedCents: 12_000,
    });
    const create = calls.find((c) => c.method === "POST" && c.url.endsWith("/api/v1/shipments"))!;
    expect(create.body).toMatchObject({
      delivery_address: { street_address: "8 Hope Road", city: "Pretoria", code: "0083", zone: "GP" },
      delivery_contact: { name: "Lerato Nkosi", mobile_number: "+27831112222" },
      service_level_code: "OVN",
    });
  });

  it("gives the drop-off PIN for parcels the store takes to a locker", async () => {
    const order = await paidPudoOrder(fetchMock);
    await updateSetting(db, actor, "shipping.pudo", {
      enabled: true,
      finderUrl: "",
      origin: "dropoff",
      originLockerId: "CG77",
      markupPercent: 20,
      markupFlatCents: 1_000,
      roundUpToCents: 500,
    });
    const calls = pudoApi(fetchMock, {
      "POST /api/v1/shipments": () =>
        json({
          id: 6870626,
          status: "deposit-pending",
          rate: 68.75,
          service_level_code: "L2LS - ECO",
          custom_tracking_reference: "TCGD000503",
          pincode: "633857",
        }),
    });
    const s = await bookPudo(db, actor, order.orderId);
    expect(s.raw).toMatchObject({ pincode: "633857", origin: "dropoff", dropoffLocker: "CG77" });
    expect(s.chargedCents).toBe(6_875);
    expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/shipments"))!.body).toMatchObject({
      collection_address: { terminal_id: "CG77" },
    });
  });

  it("does not book twice: a booking Pudo already made for the order is reused", async () => {
    const order = await paidPudoOrder(fetchMock);
    const calls = pudoApi(fetchMock, {
      "GET /api/v1/shipments": () =>
        json([
          { id: 1, customer_reference: "SOMEONE-ELSE", status: "submitted" },
          {
            id: 6870699,
            customer_reference: order.number,
            status: "deposit-pending",
            rate: "82.50",
            service_level_code: "D2LS - ECO",
            custom_tracking_reference: "TCGD000600",
          },
        ]),
    });
    const s = await bookPudo(db, actor, order.orderId);
    expect(s.trackingReference).toBe("TCGD000600");
    expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/shipments"))).toBe(false);
    // The order is now shipped, so a second click cannot book again.
    await expect(bookPudo(db, actor, order.orderId)).rejects.toThrow(/being prepared/);
  });

  it("releases the order when Pudo refuses the booking", async () => {
    const order = await paidPudoOrder(fetchMock);
    pudoApi(fetchMock, {
      "POST /api/v1/shipments": () =>
        json(
          { message: "The given data was invalid.", errors: { delivery_contact: ["Mobile is invalid"] } },
          422,
        ),
    });
    await expect(bookPudo(db, actor, order.orderId)).rejects.toThrow(/Mobile is invalid/);
    expect(await db.select().from(T.shipments).where(eq(T.shipments.orderId, order.orderId))).toHaveLength(0);
    const events = await db
      .select()
      .from(T.orderEvents)
      .where(and(eq(T.orderEvents.orderId, order.orderId), eq(T.orderEvents.type, "booking_failed")));
    expect(events).toHaveLength(1);
  });

  it("fetches a fresh label link without writing the API key to the call log", async () => {
    const order = await paidPudoOrder(fetchMock);
    pudoApi(fetchMock);
    const s = await bookPudo(db, actor, order.orderId);
    pudoApi(fetchMock, {
      "GET /generate/waybill": () => json({ url: "https://s3.example/waybill.pdf?sig=1" }),
      "GET /generate/sticker": () =>
        new Response("https://s3.example/sticker.pdf?sig=2", { headers: { "content-type": "text/plain" } }),
    });
    expect(await pudoLabelUrl(db, s.id)).toBe("https://s3.example/waybill.pdf?sig=1");
    expect(await pudoLabelUrl(db, s.id, "sticker")).toBe("https://s3.example/sticker.pdf?sig=2");
    const logged = await db.select().from(T.apiCallLog).where(eq(T.apiCallLog.integration, "pudo"));
    const labelLog = logged.find((l) => l.operation === "waybill")!;
    expect(labelLog.url).toBe("https://sandbox.api-pudo.co.za/generate/waybill/6870624?api_key=[redacted]");
    expect(JSON.stringify(logged)).not.toContain("pudo_key_123");
  });

  it("cancels with Pudo and puts the order back to being prepared", async () => {
    const order = await paidPudoOrder(fetchMock);
    pudoApi(fetchMock);
    const s = await bookPudo(db, actor, order.orderId);
    const calls = pudoApi(fetchMock, {
      "PUT /api/v1/shipments/6870624": () => json({ id: 6870624, status: "cancelled" }),
    });
    await cancelPudo(db, actor, s.id, "Customer changed locker");
    expect(calls[0]).toMatchObject({ method: "PUT", body: { status: "cancelled" } });
    const [after] = await db.select().from(T.shipments).where(eq(T.shipments.id, s.id));
    expect(after!.status).toBe("cancelled");
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o!.status).toBe("processing");
  });

  it("follows the parcel to the locker and completes the order on delivery", async () => {
    const order = await paidPudoOrder(fetchMock);
    pudoApi(fetchMock);
    const s = await bookPudo(db, actor, order.orderId);
    const calls = pudoApi(fetchMock, {
      "GET /api/v1/tracking/shipments": () =>
        json({
          shipment_id: 6870624,
          custom_tracking_reference: "TCGD000501",
          status: "delivered",
          tracking_events: [
            { id: 3, date: "2026-12-09 09:15:00.000000", status: "delivered", message: "", location: "" },
            { id: 2, date: "2026-12-08 07:00:00.000000", status: "collected", message: "", location: "" },
            {
              id: 1,
              date: "2026-12-07 11:02:25.210062",
              status: "deposit-pending",
              message: "",
              location: "",
            },
          ],
        }),
    });
    expect(await trackOpenPudoShipments(db)).toBe(1);
    expect(calls[0]!.url).toBe(
      "https://sandbox.api-pudo.co.za/api/v1/tracking/shipments?include_parcels=false&id=6870624",
    );
    const [after] = await db.select().from(T.shipments).where(eq(T.shipments.id, s.id));
    expect(after!.status).toBe("delivered");
    expect(after!.deliveredAt?.toISOString()).toBe("2026-12-09T09:15:00.000Z");
    expect(
      await db.select().from(T.shipmentEvents).where(eq(T.shipmentEvents.shipmentId, s.id)),
    ).toHaveLength(3);
    const [o] = await db.select().from(T.orders).where(eq(T.orders.id, order.orderId));
    expect(o!.status).toBe("delivered");
    // Delivered parcels are not asked about again.
    expect(await trackOpenPudoShipments(db)).toBe(0);
  });
});
