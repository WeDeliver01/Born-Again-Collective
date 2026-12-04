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
import { logger } from "@/server/logger";
import { orderPath } from "@/server/orders/context";
import { addressSchema, type CreatedOrder, createOrderFromCart } from "@/server/orders/create";
import { startPayment } from "@/server/payments/start";
import { clientIp } from "@/server/request-ip";
import { type DeliveryOption, getDeliveryOptions } from "@/server/shipping/options";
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
  const options = await getDeliveryOptions(db, cart, address ? address.data : null, {
    lockerId: input.lockerId,
    lockerName: input.lockerName,
  });
  return { ok: true, message: "", options };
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
        locker: lockerId
          ? { id: lockerId, name: field(form, "lockerName"), address: field(form, "lockerAddress") }
          : undefined,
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
