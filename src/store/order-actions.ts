"use server";

import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db/client";
import { once, submissionKey } from "@/server/idempotency";
import { logger } from "@/server/logger";
import { orderPath } from "@/server/orders/context";
import { orderByToken } from "@/server/orders/create";
import { startPayment } from "@/server/payments/start";
import { limitStore } from "./action";
import type { StoreState } from "./action-state";

/** Open the gateway again for an unpaid card or BobPay order still inside its hold. */
export async function retryPaymentAction(
  number: string,
  token: string,
  _: StoreState,
  form: FormData,
): Promise<StoreState> {
  const blocked = await limitStore("retryPayment");
  if (blocked) return blocked;
  const key = submissionKey(form);
  // A double click must not open two checkouts: the second would cancel the first.
  return once(getDb(), key && `pay:${number}:${key}`, () => retryPayment(number, token));
}

async function retryPayment(number: string, token: string): Promise<StoreState> {
  const db = getDb();
  const o = await orderByToken(db, number, token);
  if (o?.status !== "pending_payment" || !o.paymentMethod || o.paymentMethod === "eft") {
    return { ok: false, message: "This order cannot be paid now." };
  }
  if (o.expiresAt && o.expiresAt < new Date())
    return { ok: false, message: "This order has expired. Please order again." };
  try {
    const url = await startPayment(db, {
      orderId: o.id,
      number: o.number,
      accessToken: o.accessToken,
      totalCents: o.totalCents,
      paymentMethod: o.paymentMethod,
    });
    return { ok: true, message: "", redirect: url };
  } catch (err) {
    logger.error({ err, orderId: o.id }, "payment retry failed");
    return { ok: false, message: "The payment page did not open. Please try again in a minute." };
  }
}

/** Find an order by number and email and go to its private page. */
export async function trackOrderAction(_: StoreState, form: FormData): Promise<StoreState> {
  const number = String(form.get("number") ?? "")
    .trim()
    .toUpperCase();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!number || !email) return { ok: false, message: "Enter your order number and email." };
  const blocked = await limitStore("trackOrder");
  if (blocked) return blocked;
  const [o] = await getDb()
    .select({ number: schema.orders.number, accessToken: schema.orders.accessToken })
    .from(schema.orders)
    .where(and(eq(schema.orders.number, number), eq(schema.orders.email, email)));
  if (!o) return { ok: false, message: "We could not find an order with that number and email." };
  redirect(orderPath(o));
}
