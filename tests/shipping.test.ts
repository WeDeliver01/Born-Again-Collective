import { eq } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import { addToCart, ensureCart, loadCart } from "@/server/cart/service";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { createOrderFromCart } from "@/server/orders/create";
import { markOrderPaid } from "@/server/orders/lifecycle";
import { hasWebhookSource } from "@/server/payments/webhooks";
import { updateSetting } from "@/server/settings/service";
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
}

async function paidDoorOrder() {
  const tee = await makeTee(db, {}, 10);
  const cartId = await ensureCart(db, null);
  await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: 2 });
  const cart = await loadCart(db, cartId);
  const option = (await getDeliveryOptions(db, cart!, address)).find((o) => o.method === "pudo_door")!;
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

describe("courier statuses", () => {
  it("maps courier statuses loosely", () => {
    expect(mapCourierStatus("collected")).toBe("collected");
    expect(mapCourierStatus("in-transit")).toBe("in_transit");
    expect(mapCourierStatus("at-destination-hub")).toBe("in_transit");
    expect(mapCourierStatus("out-for-delivery")).toBe("out_for_delivery");
    expect(mapCourierStatus("delivered")).toBe("delivered");
    expect(mapCourierStatus("failed-delivery")).toBe("failed");
    expect(mapCourierStatus("cancelled")).toBe("cancelled");
    expect(mapCourierStatus("submitted")).toBeNull();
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

  it("offers only Pudo, at the admin's flat prices while Pudo is not in Integrations", async () => {
    const tee = await makeTee(db, {}, 10);
    const cartId = await ensureCart(db, null);
    await addToCart(db, cartId, { variantId: tee.variants[0]!.id, quantity: 1 });
    const cart = (await loadCart(db, cartId))!;
    await updateSetting(db, actor, "shipping.fallback_rates", {
      doorDefaultCents: 12_000,
      doorByProvince: { "Western Cape": 15_000 },
      pudoCents: 6_500,
    });

    const door = await getDeliveryOptions(db, cart, address);
    expect(door).toEqual([
      expect.objectContaining({
        method: "pudo_door",
        serviceCode: "pudo-door-flat",
        serviceName: "Pudo to your door",
        amountCents: 12_000,
        fallback: false,
      }),
    ]);
    const capeTown = await getDeliveryOptions(db, cart, { ...address, province: "Western Cape" });
    expect(capeTown[0]!.amountCents).toBe(15_000);

    const locker = await getDeliveryOptions(db, cart, address, {
      lockerId: "engen rivonia",
      lockerName: "Engen Rivonia",
    });
    expect(locker).toEqual([
      expect.objectContaining({
        method: "pudo",
        amountCents: 6_500,
        fallback: false,
        detail: "Engen Rivonia",
      }),
    ]);
    // Nothing went to a courier: Pudo is not set up and The Courier Guy is gone.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hasWebhookSource("shiplogic")).toBe(false);

    // With Pudo switched off there is no delivery, only collection where offered.
    await updateSetting(db, actor, "shipping.pudo", { enabled: false, finderUrl: "" });
    expect(await getDeliveryOptions(db, cart, address)).toEqual([]);
  });

  it("records a Pudo shipment booked in the Pudo portal", async () => {
    const order = await paidDoorOrder();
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
