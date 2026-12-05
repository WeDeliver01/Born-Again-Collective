"use server";

import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { z } from "zod";
import { getDb, schema } from "@/db/client";
import { readCartId } from "@/server/cart/cookie";
import { loadCart } from "@/server/cart/service";
import { rememberAddress } from "@/server/customers/service";
import { getCustomer } from "@/server/customers/session";
import { once, submissionKey } from "@/server/idempotency";
import { getIntegrationCredentials } from "@/server/integrations/service";
import { logger } from "@/server/logger";
import { orderPath } from "@/server/orders/context";
import { addressSchema, type CreatedOrder, createOrderFromCart } from "@/server/orders/create";
import { startPayment } from "@/server/payments/start";
import { clientIp } from "@/server/request-ip";
import { getSetting } from "@/server/settings/service";
import { type DeliveryOption, getDeliveryChoices } from "@/server/shipping/options";
import { findLocker, type LockerMatch, searchLockers } from "@/server/shipping/pudo";
import { limitStore, runStore, type StoreState } from "./action";

const contactSchema = z.object({
  email: z.email().max(200),
  firstName: z.string().max(60),
  phone: z.string().max(20),
  whatsappOptIn: z.boolean(),
});

/** Remember contact details on the bag as soon as they are typed, for abandoned-cart reminders. */
export async function saveContactAction(input: z.input<typeof contactSchema>): Promise<void> {
  const parsed = contactSchema.safeParse(input);
  const cartId = await readCartId();
  if (!parsed.success || !cartId) return;
  if (await limitStore("saveContact")) return;
  await getDb()
    .update(schema.carts)
    .set({
      email: parsed.data.email.toLowerCase(),
      firstName: parsed.data.firstName,
      phone: parsed.data.phone,
      whatsappOptIn: parsed.data.whatsappOptIn,
      lastActivityAt: new Date(),
    })
    .where(eq(schema.carts.id, cartId));
}

export interface DeliveryResult {
  ok: boolean;
  message: string;
  options: DeliveryOption[];
  /** Why there is no Pudo option for this bag, when Pudo said so (too big for a locker). */
  lockerNotice?: string;
}

/** Whether checkout searches Pudo's own locker list (Pudo set up in Integrations and switched on). */
async function lockerSearchOn(): Promise<boolean> {
  const db = getDb();
  const [pudo, creds] = await Promise.all([
    getSetting(db, "shipping.pudo"),
    getIntegrationCredentials(db, "pudo"),
  ]);
  return pudo.enabled && Boolean(creds?.config.apiKey);
}

export interface LockerSearchResult {
  ok: boolean;
  message: string;
  lockers: LockerMatch[];
}

/** Pudo lockers for the checkout picker, by name, area or postal code, or nearest to the customer. */
export async function searchLockersAction(input: {
  query?: string;
  lat?: number;
  lng?: number;
}): Promise<LockerSearchResult> {
  const parsed = z
    .object({
      query: z.string().trim().max(80).optional(),
      lat: z.number().min(-90).max(90).optional(),
      lng: z.number().min(-180).max(180).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "Search for a locker by name or area.", lockers: [] };
  const blocked = await limitStore("lockerSearch");
  if (blocked) return { ok: false, message: blocked.message, lockers: [] };
  if (!(await lockerSearchOn()))
    return { ok: false, message: "Locker search is not available.", lockers: [] };
  try {
    return { ok: true, message: "", lockers: await searchLockers(getDb(), parsed.data) };
  } catch (err) {
    logger.warn({ err }, "pudo locker search failed");
    return { ok: false, message: "Lockers could not be loaded. Please try again in a minute.", lockers: [] };
  }
}

/**
 * The locker as Pudo names it. With locker search on, a locker Pudo does not list is refused and
 * the name and address come from Pudo, never from the browser. If Pudo's list cannot be loaded
 * right now, the locker the customer picked is kept, so a Pudo outage never loses a sale; the
 * admin books by its code either way.
 */
async function resolveLocker(
  id: string,
  posted: { name: string; address: string },
): Promise<{ id: string; name: string; address: string } | null> {
  if (!(await lockerSearchOn())) return { id, ...posted };
  let l: Awaited<ReturnType<typeof findLocker>>;
  try {
    l = await findLocker(getDb(), id);
  } catch (err) {
    logger.warn({ err }, "pudo locker list unavailable, keeping the customer's locker");
    return { id, name: posted.name || id, address: posted.address };
  }
  return l ? { id: l.code, name: l.name, address: l.address } : null;
}

export async function deliveryOptionsAction(input: {
  address: unknown | null;
  lockerId?: string;
  lockerName?: string;
}): Promise<DeliveryResult> {
  const cartId = await readCartId();
  if (!cartId) return { ok: false, message: "Your bag has expired.", options: [] };
  const blocked = await limitStore("deliveryOptions");
  if (blocked) return { ok: false, message: blocked.message, options: [] };
  const address = input.address === null ? null : addressSchema.safeParse(input.address);
  if (address && !address.success)
    return { ok: false, message: "Complete your address to see delivery prices.", options: [] };
  const db = getDb();
  const cart = await loadCart(db, cartId);
  if (!cart) return { ok: false, message: "Your bag has expired.", options: [] };
  const locker = input.lockerId
    ? await resolveLocker(input.lockerId.slice(0, 60), { name: input.lockerName ?? "", address: "" })
    : null;
  if (input.lockerId && !locker)
    return { ok: false, message: "Choose your locker from the list.", options: [] };
  const { options, pudoUnavailable } = await getDeliveryChoices(db, cart, address ? address.data : null, {
    lockerId: locker?.id,
    lockerName: locker?.name,
  });
  return {
    ok: true,
    message: "",
    options,
    ...(pudoUnavailable ? { lockerNotice: pudoUnavailable } : {}),
  };
}

function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export async function placeOrderAction(_: StoreState, form: FormData): Promise<StoreState> {
  const cartId = await readCartId();
  if (!cartId) return { ok: false, message: "Your bag has expired. Please add your items again." };
  const blocked = await limitStore("placeOrder");
  if (blocked) return blocked;
  // A second click on "Place order" waits for the first and gets the same answer: one order,
  // one payment page.
  const key = submissionKey(form);
  return once(getDb(), key && `order:${cartId}:${key}`, () => placeOrder(cartId, form));
}

async function placeOrder(cartId: string, form: FormData): Promise<StoreState> {
  const h = await headers();
  const ip = clientIp(h);
  const delivery = field(form, "deliveryType");
  const address =
    delivery === "pickup"
      ? null
      : {
          firstName: field(form, "firstName"),
          lastName: field(form, "lastName"),
          phone: field(form, "phone"),
          company: field(form, "address.company") || undefined,
          line1: field(form, "address.line1"),
          line2: field(form, "address.line2") || undefined,
          suburb: field(form, "address.suburb") || undefined,
          city: field(form, "address.city"),
          province: field(form, "address.province"),
          postalCode: field(form, "address.postalCode"),
        };
  const lockerId = field(form, "lockerId");
  const locker = lockerId
    ? await resolveLocker(lockerId.slice(0, 60), {
        name: field(form, "lockerName"),
        address: field(form, "lockerAddress"),
      })
    : undefined;
  if (lockerId && !locker)
    return {
      ok: false,
      message: "Choose your locker from the list.",
      fieldErrors: { locker: "Choose a locker" },
      at: Date.now(),
    };
  const customer = await getCustomer();
  const result = await runStore(async (tx) => {
    const order = await createOrderFromCart(
      tx,
      cartId,
      {
        email: field(form, "email"),
        phone: field(form, "phone"),
        firstName: field(form, "firstName"),
        lastName: field(form, "lastName"),
        address: address as never,
        quoteId: field(form, "quoteId"),
        locker: locker ?? undefined,
        paymentMethod: field(form, "paymentMethod") as never,
        note: field(form, "note"),
        whatsappOptIn: form.get("whatsappOptIn") === "on",
        acceptTerms: (form.get("acceptTerms") === "on") as true,
      },
      { ip, userId: customer?.userId ?? null, customerId: customer?.id ?? null },
    );
    if (customer && address && delivery === "delivery")
      await rememberAddress(tx, customer.id, address as never);
    return { ok: true, message: "Order placed", redirect: JSON.stringify(order) };
  });
  if (!result.ok || !result.redirect) return result;
  // The order is committed. Starting the payment happens outside that transaction so a gateway
  // outage cannot undo the order; the customer can retry payment from the order page.
  const order: CreatedOrder = JSON.parse(result.redirect);
  try {
    return { ok: true, message: "Redirecting to payment", redirect: await startPayment(getDb(), order) };
  } catch (err) {
    logger.error({ err, orderId: order.orderId }, "payment start failed");
    return {
      ok: true,
      message: "Your order is saved but the payment page did not open. Try again from your order page.",
      redirect: orderPath(order),
    };
  }
}
