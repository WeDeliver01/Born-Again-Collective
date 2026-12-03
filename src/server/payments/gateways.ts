import { and, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { PaymentMethod } from "@/db/schema/commerce";
import { UserError } from "@/server/errors";
import type { CreatedOrder } from "@/server/orders/create";

const T = schema;

export interface Gateway {
  method: Exclude<PaymentMethod, "eft">;
  /** Create the hosted payment and return the URL to send the customer to. */
  start(db: DbOrTx, order: CreatedOrder): Promise<string>;
}

/** The gateway is off, misconfigured or did not answer. The customer sees the message. */
export class PaymentUnavailableError extends UserError {}

const gateways = new Map<string, Gateway>();

export function registerGateway(g: Gateway) {
  gateways.set(g.method, g);
}

export function gatewayFor(method: Exclude<PaymentMethod, "eft">): Gateway {
  const g = gateways.get(method);
  if (!g) throw new Error(`Payment gateway "${method}" is not available`);
  return g;
}

/**
 * The payment row for a new attempt at the gateway. The row created with the order is used the
 * first time; a retry gets a fresh row (and so a fresh checkout), and the earlier attempt is
 * marked cancelled. A late notification for the earlier attempt still pays the order, because
 * notifications find their payment by id, whatever its status.
 */
export async function paymentAttempt(
  db: DbOrTx,
  order: CreatedOrder,
  provider: Exclude<PaymentMethod, "eft">,
  mode: "live" | "sandbox",
) {
  const pending = await db
    .select()
    .from(T.payments)
    .where(and(eq(T.payments.orderId, order.orderId), eq(T.payments.status, "pending")));
  const fresh = pending.find((p) => p.provider === provider && !p.checkoutId);
  if (fresh) {
    await db.update(T.payments).set({ mode, updatedAt: new Date() }).where(eq(T.payments.id, fresh.id));
    return { ...fresh, mode };
  }
  for (const p of pending) {
    await db
      .update(T.payments)
      .set({ status: "cancelled", failureReason: "Replaced by a new payment attempt", updatedAt: new Date() })
      .where(eq(T.payments.id, p.id));
  }
  const [row] = await db
    .insert(T.payments)
    .values({ orderId: order.orderId, provider, amountCents: order.totalCents, status: "pending", mode })
    .returning();
  return row!;
}

/** Customer-facing return links for a gateway. Failure and cancel land on the same message. */
export function returnUrls(orderUrl: string) {
  return {
    success: `${orderUrl}&payment=success`,
    cancel: `${orderUrl}&payment=cancelled`,
  };
}
