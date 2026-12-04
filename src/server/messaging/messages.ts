import "server-only";
import { eq } from "drizzle-orm";
import { schema } from "@/db/client";
import { orderUrl } from "@/server/orders/context";
import { cartWhatsAppMessage } from "@/server/recovery/service";
import type { WhatsAppParamsBuilder } from "./whatsapp";

/** Recipient and template parameters for each kind of WhatsApp message, read fresh at send time. */
export const whatsappMessage: WhatsAppParamsBuilder = async (db, p) => {
  if (p.kind === "abandoned_cart") return p.cartId ? cartWhatsAppMessage(db, p.cartId) : null;
  if (!p.orderId) return null;
  const [row] = await db
    .select({ o: schema.orders, optIn: schema.customers.whatsappOptIn, phone: schema.customers.phone })
    .from(schema.orders)
    .innerJoin(schema.customers, eq(schema.customers.id, schema.orders.customerId))
    .where(eq(schema.orders.id, p.orderId));
  if (!row?.optIn) return null;
  const phone = row.o.phone || row.phone;
  if (!phone) return null;
  const [trackingUrl] = p.params ?? [];
  return {
    phone,
    params: [row.o.firstName || "there", row.o.number, trackingUrl || orderUrl(row.o)],
    relatedType: "order",
    relatedId: row.o.id,
  };
};
