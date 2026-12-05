import { asc, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { env } from "@/env";
import { escapeHtml } from "@/server/notifications/templates";
import { PAYMENT_LABELS } from "@/server/payments/methods";
import { getSetting } from "@/server/settings/service";
import { formatMoney } from "@/ui/format";

const T = schema;

/** Site-relative link to the customer's private order page. */
export function orderPath(o: { number: string; accessToken: string }): string {
  return `/orders/${o.number}?t=${o.accessToken}`;
}

/** Absolute link, for emails and payment gateways. */
export function orderUrl(o: { number: string; accessToken: string }): string {
  return `${env().APP_URL}${orderPath(o)}`;
}

export const DELIVERY_LABELS: Record<string, string> = {
  // Orders from before Pudo was the only courier.
  courier_guy: "The Courier Guy",
  pudo: "Pudo locker",
  pudo_door: "Pudo to your door",
  pickup: "Collect from studio",
};

/** Variables and prepared blocks for order emails, read fresh when the email is sent. */
export async function orderEmailContext(db: DbOrTx, orderId: string) {
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, orderId));
  if (!o) return null;
  const lines = await db
    .select()
    .from(T.orderLines)
    .where(eq(T.orderLines.orderId, orderId))
    .orderBy(asc(T.orderLines.position));
  const [bank, pickup, windowSetting] = await Promise.all([
    getSetting(db, "store.eft_bank_details"),
    getSetting(db, "shipping.pickup"),
    getSetting(db, "orders.payment_window"),
  ]);
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:4px 0;color:#6e6e73">${escapeHtml(label)}</td><td style="padding:4px 0;text-align:right${strong ? ";font-weight:600" : ""}">${escapeHtml(value)}</td></tr>`;
  const lineHtml = lines
    .map((l) => {
      const extras = [
        l.variantTitle,
        l.personalisation.baptism
          ? `“${l.personalisation.baptism.quoteText}”, ${l.personalisation.baptism.date}`
          : "",
        l.personalisation.giftMessage ? `Card: ${l.personalisation.giftMessage}` : "",
      ]
        .filter(Boolean)
        .map((x) => `<div style="font-size:13px;color:#6e6e73">${escapeHtml(x)}</div>`)
        .join("");
      return `<tr><td style="padding:10px 0;border-top:1px solid #e5e5ea;${l.parentLineId ? "padding-left:16px;" : ""}">${escapeHtml(l.productTitle)} × ${l.quantity}${extras}</td><td style="padding:10px 0;border-top:1px solid #e5e5ea;text-align:right;vertical-align:top">${formatMoney(l.lineTotalCents)}</td></tr>`;
    })
    .join("");
  const totals = [
    row("Subtotal", formatMoney(o.subtotalCents)),
    o.discountCents
      ? row(`Discount${o.couponCode ? ` (${o.couponCode})` : ""}`, `−${formatMoney(o.discountCents)}`)
      : "",
    row(
      o.delivery ? (DELIVERY_LABELS[o.delivery.method] ?? "Delivery") : "Delivery",
      o.shippingCents ? formatMoney(o.shippingCents) : "Free",
    ),
    row("Total", formatMoney(o.totalCents), true),
    o.taxCents ? row("Includes VAT", formatMoney(o.taxCents)) : "",
  ].join("");
  const orderSummary = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 20px">${lineHtml}<tr><td colspan="2" style="border-top:1px solid #e5e5ea;padding-top:8px"></td></tr>${totals}</table>`;
  const orderSummaryText = [
    ...lines.map(
      (l) =>
        `${l.productTitle}${l.variantTitle ? ` (${l.variantTitle})` : ""} x ${l.quantity}: ${formatMoney(l.lineTotalCents)}`,
    ),
    `Delivery: ${o.shippingCents ? formatMoney(o.shippingCents) : "Free"}`,
    `Total: ${formatMoney(o.totalCents)}`,
  ].join("\n");
  const eftDetails = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;background:#f5f5f7;border-radius:12px;padding:16px;margin:8px 0 20px">${[
    row("Account holder", bank.accountHolder),
    row("Bank", bank.bank),
    row("Account number", bank.accountNumber),
    row("Branch code", bank.branchCode),
    row("Account type", bank.accountType),
    row("Reference", o.number, true),
    row("Amount", formatMoney(o.totalCents), true),
  ].join("")}</table>`;
  const eftText = `Account holder: ${bank.accountHolder}\nBank: ${bank.bank}\nAccount number: ${bank.accountNumber}\nBranch code: ${bank.branchCode}\nReference: ${o.number}\nAmount: ${formatMoney(o.totalCents)}`;
  return {
    order: o,
    vars: {
      firstName: o.firstName,
      lastName: o.lastName,
      orderNumber: o.number,
      orderUrl: orderUrl(o),
      total: formatMoney(o.totalCents),
      deliveryMethod: o.delivery
        ? `${DELIVERY_LABELS[o.delivery.method]}${o.delivery.locker ? `, ${o.delivery.locker.name}` : ""}`
        : "",
      paymentMethod: o.paymentMethod ? PAYMENT_LABELS[o.paymentMethod] : "",
      eftHours: String(windowSetting.eftHours),
      pickupAddress: pickup.address,
      pickupHours: pickup.hours,
      adminUrl: `${env().APP_URL}/admin/orders/${o.id}`,
      orderSummary,
      eftDetails,
    } as Record<string, string>,
    textBlocks: { orderSummary: orderSummaryText, eftDetails: eftText },
  };
}
