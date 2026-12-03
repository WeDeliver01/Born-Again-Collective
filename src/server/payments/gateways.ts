import type { DbOrTx } from "@/db/client";
import type { PaymentMethod } from "@/db/schema/commerce";
import type { CreatedOrder } from "@/server/orders/create";

export interface Gateway {
  method: Exclude<PaymentMethod, "eft">;
  /** Create the hosted payment and return the URL to send the customer to. */
  start(db: DbOrTx, order: CreatedOrder): Promise<string>;
}

const gateways = new Map<string, Gateway>();

export function registerGateway(g: Gateway) {
  gateways.set(g.method, g);
}

export function gatewayFor(method: Exclude<PaymentMethod, "eft">): Gateway {
  const g = gateways.get(method);
  if (!g) throw new Error(`Payment gateway "${method}" is not available`);
  return g;
}
