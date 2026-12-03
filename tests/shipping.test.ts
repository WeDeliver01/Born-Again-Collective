import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { saveIntegration } from "@/server/integrations/service";
import { createOrderFromCart } from "@/server/orders/create";
import { markOrderPaid } from "@/server/orders/lifecycle";
import { receiveWebhook } from "@/server/payments/webhooks";
import { updateSetting } from "@/server/settings/service";
import {
  bookCourierGuy,
  cancelCourierGuy,
  rateFromShipLogic,
  trackOpenShipments,
} from "@/server/shipping/courier-guy";
import { getDeliveryOptions } from "@/server/shipping/options";
import { buildParcels } from "@/server/shipping/parcels";
import { createManualShipment, mapCourierStatus } from "@/server/shipping/shipments";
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

const address = {
  firstName: "Lerato",
  lastName: "Nkosi",
  phone: "0831112222",
  line1: "8 Hope Road",
  suburb: "Hatfield",
  city: "Pretoria",
  province: "Gauteng" as const,
  postalCode: "0083",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function setupStore() {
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
  await saveIntegration(db, actor, "courier_guy", {
    enabled: true,
    publicConfig: {},
    secrets: { apiKey: "sl_key_123", webhookSecret: "tracking-secret-value" },
  });
}

const shipLogicRates = {
  rates: [
    {
      rate: 145.5,
      service_level: { code: "ONX", name: "Overnight", delivery_date_to: "2026-12-05T10:00:00Z" },
    },
    { rate: 99, service_level: { code: "ECO", name: "Economy", delivery_date_to: "2026-12-08T10:00:00Z" } },
    { rate: 900, service_level: { code: "SPX", name: "Special" } },
  ],
};

async function paidCourierOrder(fetchMock: ReturnType<typeof vi.spyOn>) {
  const tee = await makeTee(db, {}, 10);
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: 2 });
  const cart = await loadCart(db, cartId);
  fetchMock.mockResolvedValueOnce(json(shipLogicRates));
  const option = (await getDeliveryOptions(db, cart!, address)).find((o) => o.serviceCode === "ECO")!;
  const order = await db.transaction((tx) =>
    createOrderFromCart(tx, cartId, {
      email: "lerato@example.com",
      phone: "0831112222",
      firstName: "Lerato",
      lastName: "Nkosi",
      address,
      quoteId: option.quoteId,
      paymentMethod: "eft",
      acceptTerms: true,
    }),
  );
  await db.transaction((tx) =>
    markOrderPaid(tx, order.orderId, { method: "eft", amountCents: order.totalCents }),
  );
  return order;
}

const orderRow = async (id: string) => (await db.select().from(T.orders).where(eq(T.orders.id, id)))[0]!;

describe("parcels", () => {
  const tee = { id: "p1", lengthMm: 300, widthMm: 250, heightMm: 30 };
  const boxes = [
    {
      name: "Large",
      lengthMm: 450,
      widthMm: 350,
      heightMm: 200,
      maxWeightGrams: 8_000,
      emptyWeightGrams: 300,
    },
    {
      name: "Mailer",
      lengthMm: 350,
      widthMm: 280,
      heightMm: 60,
      maxWeightGrams: 2_000,
      emptyWeightGrams: 80,
    },
  ];

  it("sizes one parcel from the items without boxes", () => {
    expect(buildParcels([{ productId: "p1", units: 3, weightGrams: 250 }], [tee])).toEqual([
      { weightGrams: 750, lengthMm: 300, widthMm: 250, heightMm: 90 },
    ]);
  });

  it("uses the smallest box that fits, and splits when nothing does", () => {
    expect(buildParcels([{ productId: "p1", units: 1, weightGrams: 250 }], [tee], boxes)).toEqual([
      { lengthMm: 350, widthMm: 280, heightMm: 60, weightGrams: 330, description: "Mailer" },
    ]);
    expect(buildParcels([{ productId: "p1", units: 5, weightGrams: 250 }], [tee], boxes)[0]).toMatchObject({
      description: "Large",
      weightGrams: 1_550,
    });
    const many = buildParcels([{ productId: "p1", units: 40, weightGrams: 250 }], [tee], boxes);
    expect(many.length).toBeGreaterThan(1);
    expect(many.every((p) => p.weightGrams <= 8_000)).toBe(true);
    expect(many.reduce((s, p) => s + p.weightGrams - 300, 0)).toBe(40 * 250);
  });
});

describe("courier statuses and rates", () => {
  it("maps ShipLogic statuses loosely", () => {
    expect(mapCourierStatus("collected")).toBe("collected");
    expect(mapCourierStatus("in-transit")).toBe("in_transit");
    expect(mapCourierStatus("at-destination-hub")).toBe("in_transit");
    expect(mapCourierStatus("out-for-delivery")).toBe("out_for_delivery");
    expect(mapCourierStatus("delivered")).toBe("delivered");
    expect(mapCourierStatus("failed-delivery")).toBe("failed");
    expect(mapCourierStatus("cancelled")).toBe("cancelled");
    expect(mapCourierStatus("submitted")).toBeNull();
  });

  it("reads ShipLogic rates and leaves out special trips", () => {
    expect(rateFromShipLogic(shipLogicRates.rates[1]!)).toMatchObject({
      serviceCode: "ECO",
      amountCents: 9_900,
      serviceName: "The Courier Guy, Economy",
    });
    expect(rateFromShipLogic(shipLogicRates.rates[2]!)).toBeNull();
    expect(rateFromShipLogic({ rate: 0, service_level: { code: "ECO" } })).toBeNull();
  });
});

describe("delivery", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(async () => {
    await resetTables(db, COMMERCE_TABLES);
    await setupStore();
    fetchMock = vi.spyOn(globalThis, "fetch");
  });
  afterEach(() => fetchMock.mockRestore());

  it("quotes live Courier Guy rates, falls back to the flat rate, and offers Pudo at its fixed price", async () => {
    const tee = await makeTee(db, {}, 10);
    const cartId = await ensureCart(db, null);
    await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: 1 });
    const cart = (await loadCart(db, cartId))!;

    fetchMock.mockResolvedValueOnce(json(shipLogicRates));
    const live = await getDeliveryOptions(db, cart, address);
    expect(live.map((o) => [o.serviceCode, o.amountCents, o.fallback])).toEqual([
      ["ECO", 9_900, false],
      ["ONX", 14_550, false],
    ]);
    const body = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.shiplogic.com/v2/rates");
    expect(body.delivery_address).toMatchObject({
      street_address: "8 Hope Road",
      local_area: "Hatfield",
      code: "0083",
    });
    expect(body.delivery_address.contact).toMatchObject({ name: "Lerato Nkosi" });
    expect(body.service_level_code).toBe("");

    fetchMock.mockResolvedValueOnce(json({ rates: null }));
    const fallback = await getDeliveryOptions(db, cart, address);
    expect(fallback).toEqual([
      expect.objectContaining({ serviceCode: "tcg-flat", fallback: true, amountCents: 12_000 }),
    ]);

    // Pudo is off until switched on, then priced at the admin's Pudo rate.
    fetchMock.mockResolvedValue(json({ rates: null }));
    expect(
      (await getDeliveryOptions(db, cart, address, { lockerId: "engen rivonia" })).some(
        (o) => o.method === "pudo",
      ),
    ).toBe(false);
    await updateSetting(db, actor, "shipping.pudo", { enabled: true, finderUrl: "https://www.pudo.co.za" });
    const pudo = (
      await getDeliveryOptions(db, cart, address, { lockerId: "engen rivonia", lockerName: "Engen Rivonia" })
    ).find((o) => o.method === "pudo");
    expect(pudo).toMatchObject({ amountCents: 6_500, fallback: false });
  });

  it("books The Courier Guy once, records the waybill and emails the customer", async () => {
    const order = await paidCourierOrder(fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ shipments: [] }))
      .mockResolvedValueOnce(
        json({ id: 98765, short_tracking_reference: "ABC123", rate: 101.2, status: "submitted" }),
      );
    const shipment = await bookCourierGuy(db, actor, order.orderId, { serviceCode: "eco" });
    expect(shipment).toMatchObject({
      provider: "courier_guy",
      providerShipmentId: "98765",
      trackingReference: "ABC123",
      chargedCents: 10_120,
      status: "booked",
    });
    const create = fetchMock.mock.calls.at(-1)!;
    expect(create[0]).toBe("https://api.shiplogic.com/v2/shipments");
    const body = JSON.parse(String((create[1] as RequestInit).body));
    expect(body).toMatchObject({
      customer_reference: order.number,
      service_level_code: "ECO",
      delivery_contact: { name: "Lerato Nkosi", mobile_number: "0831112222", email: "lerato@example.com" },
      collection_address: { street_address: "1 Studio Lane", city: "Johannesburg" },
    });
    expect(body.delivery_address.contact).toBeUndefined();
    expect(body.parcels[0]).toMatchObject({ submitted_weight_kg: 0.6 });
    expect((await orderRow(order.orderId)).status).toBe("shipped");
    const email = (await db.select().from(T.jobs)).find(
      (j) => (j.payload as { template?: string }).template === "order_shipped",
    );
    expect((email!.payload as { vars: Record<string, string> }).vars).toMatchObject({
      courierName: "The Courier Guy",
      trackingNumber: "ABC123",
      trackingUrl: expect.stringContaining(`https://shop.example/orders/${order.number}`),
    });
    await expect(bookCourierGuy(db, actor, order.orderId, { serviceCode: "ECO" })).rejects.toThrow();
  });

  it("adopts a booking ShipLogic already has instead of booking twice", async () => {
    const order = await paidCourierOrder(fetchMock);
    fetchMock.mockResolvedValueOnce(
      json({ shipments: [{ id: 555, short_tracking_reference: "OLD555", status: "submitted" }] }),
    );
    const s = await bookCourierGuy(db, actor, order.orderId, { serviceCode: "ECO" });
    expect(s.trackingReference).toBe("OLD555");
    expect(
      fetchMock.mock.calls.filter((c: unknown[]) => String(c[0]).endsWith("/v2/shipments")),
    ).toHaveLength(0);
  });

  it("releases the order when ShipLogic refuses the booking", async () => {
    const order = await paidCourierOrder(fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ shipments: [] }))
      .mockResolvedValueOnce(json({ message: "no service levels available" }, 400));
    await expect(bookCourierGuy(db, actor, order.orderId, { serviceCode: "ECO" })).rejects.toThrow(
      /no service levels available/,
    );
    expect(await db.select().from(T.shipments)).toHaveLength(0);
    expect((await orderRow(order.orderId)).status).toBe("processing");
    const events = await db.select().from(T.orderEvents).where(eq(T.orderEvents.orderId, order.orderId));
    expect(events.some((e) => e.type === "booking_failed")).toBe(true);
  });

  it("applies tracking from the webhook and the scheduled check, and delivery completes the order", async () => {
    const order = await paidCourierOrder(fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ shipments: [] }))
      .mockResolvedValueOnce(json({ id: 1, short_tracking_reference: "TRK1" }));
    const shipment = await bookCourierGuy(db, actor, order.orderId, { serviceCode: "ECO" });

    fetchMock.mockResolvedValueOnce(
      json({
        shipments: [
          {
            status: "in-transit",
            tracking_events: [
              { status: "collected", date: "2026-12-03T09:00:00Z", message: "Collected", location: "JHB" },
              { status: "in-transit", date: "2026-12-03T18:00:00Z", message: "At hub", location: "JHB hub" },
            ],
          },
        ],
      }),
    );
    expect(await trackOpenShipments(db)).toBe(1);
    let [s] = await db.select().from(T.shipments).where(eq(T.shipments.id, shipment.id));
    expect(s!.status).toBe("in_transit");
    expect(await trackOpenShipments(db)).toBe(0); // checked recently

    const body = JSON.stringify({
      short_tracking_reference: "TRK1",
      status: "delivered",
      tracking_events: [
        { status: "delivered", date: "2026-12-04T11:00:00Z", message: "Delivered", location: "Pretoria" },
      ],
    });
    const bad = await receiveWebhook(db, "shiplogic", {
      headers: { authorization: "nope" },
      body,
      sourceIp: null,
    });
    expect(bad.status).toBe("rejected");
    const ok = await receiveWebhook(db, "shiplogic", {
      headers: { authorization: "tracking-secret-value" },
      body,
      sourceIp: null,
    });
    expect(ok.status).toBe("processed");
    [s] = await db.select().from(T.shipments).where(eq(T.shipments.id, shipment.id));
    expect(s).toMatchObject({ status: "delivered" });
    expect((await orderRow(order.orderId)).status).toBe("delivered");
    const again = await receiveWebhook(db, "shiplogic", {
      headers: { authorization: "tracking-secret-value" },
      body,
      sourceIp: null,
    });
    expect(again.note).toBe("Duplicate");
    expect(
      await db.select().from(T.shipmentEvents).where(eq(T.shipmentEvents.shipmentId, shipment.id)),
    ).toHaveLength(3);
    const templates = (await db.select().from(T.jobs)).map(
      (j) => (j.payload as { template?: string }).template,
    );
    expect(templates.filter((t) => t === "order_delivered")).toHaveLength(1);
  });

  it("cancels a booking with ShipLogic and puts the order back", async () => {
    const order = await paidCourierOrder(fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ shipments: [] }))
      .mockResolvedValueOnce(json({ id: 2, short_tracking_reference: "CXL2" }));
    const s = await bookCourierGuy(db, actor, order.orderId, { serviceCode: "ECO" });
    fetchMock.mockResolvedValueOnce(json({ status: "cancelled" }));
    await cancelCourierGuy(db, actor, s.id, "Wrong size packed");
    const call = fetchMock.mock.calls.at(-1)!;
    expect(call[0]).toBe("https://api.shiplogic.com/v2/shipments/cancel");
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ tracking_reference: "CXL2" });
    expect((await orderRow(order.orderId)).status).toBe("processing");
  });

  it("records a Pudo shipment booked in the Pudo portal", async () => {
    const order = await paidCourierOrder(fetchMock);
    await expect(
      createManualShipment(db, actor, order.orderId, { carrier: "other", trackingReference: "X12345" }),
    ).rejects.toThrow(/Name the courier/);
    const s = await createManualShipment(db, actor, order.orderId, {
      carrier: "pudo",
      trackingReference: "PUDO-777",
      trackingUrl: "",
    });
    expect(s).toMatchObject({ provider: "pudo", trackingReference: "PUDO-777" });
    expect((await orderRow(order.orderId)).status).toBe("shipped");
  });
});
