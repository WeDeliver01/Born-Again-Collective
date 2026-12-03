import "server-only";
import type { DbOrTx } from "@/db/client";
import { orderPath } from "@/server/orders/context";
import type { CreatedOrder } from "@/server/orders/create";
import { gatewayFor } from "./gateways";
import "./register";

/**
 * Where to send the customer after the order is created: the gateway's hosted payment page for
 * card and BobPay, or the order page with bank details for EFT.
 */
export async function startPayment(db: DbOrTx, order: CreatedOrder): Promise<string> {
  if (order.paymentMethod === "eft") return orderPath(order);
  const gateway = gatewayFor(order.paymentMethod);
  return gateway.start(db, order);
}
