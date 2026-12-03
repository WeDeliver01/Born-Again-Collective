import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema } from "@/db/client";
import { callApi } from "@/server/integrations/http";
import {
  getIntegrationCredentials,
  getStoredCredentials,
  type IntegrationCredentials,
  markIntegrationResult,
} from "@/server/integrations/service";
import { logger } from "@/server/logger";
import { orderUrl } from "@/server/orders/context";
import { addOrderEvent } from "@/server/orders/events";
import { markOrderPaid } from "@/server/orders/lifecycle";
import { recordSystemEvent } from "@/server/system-events";
import { PaymentUnavailableError, paymentAttempt, registerGateway, returnUrls } from "./gateways";
import { registerWebhookSource, WebhookRejected, webhookUrl } from "./webhooks";

/**
 * BobPay hosted payment page (card and instant EFT).
 *
 * We create a one-time payment link and send the customer to it. BobPay posts the outcome to
 * /api/webhooks/bobpay. A notification is trusted only when:
 *   1. it came from BobPay's published address for the current mode, and
 *   2. BobPay confirms it when we post it back to /v2/payments/intents/validate.
 * The MD5 signature BobPay documents is checked and a mismatch is logged, but it is not a gate:
 * in production BobPay has been seen sending notifications with an empty signature, and enforcing
 * it would leave paid orders unpaid. The amount is compared with the order in markOrderPaid.
 *
 * Contract from developer.bobpay.co.za. BobPay has no refund API we rely on: refunds are manual.
 */
const SOURCE_IPS = { sandbox: ["13.245.58.93"], live: ["13.246.100.25"] } as const;

function apiBase(mode: IntegrationCredentials["mode"]) {
  return mode === "sandbox" ? "https://api.sandbox.bobpay.co.za" : "https://api.bobpay.co.za";
}

registerGateway({
  method: "bobpay",
  async start(db, order) {
    const creds = await getIntegrationCredentials(db, "bobpay");
    if (!creds?.config.apiToken)
      throw new PaymentUnavailableError("BobPay is not available right now. Please choose another method.");
    const [o] = await db
      .select({ email: schema.orders.email, phone: schema.orders.phone })
      .from(schema.orders)
      .where(eq(schema.orders.id, order.orderId));
    const payment = await paymentAttempt(db, order, "bobpay", creds.mode);
    const urls = returnUrls(orderUrl(order));
    type LinkResponse = { id?: number; uuid?: string; url?: string; short_url?: string; message?: string };
    const res = await callApi<LinkResponse>(db, {
      integration: "bobpay",
      operation: "create_payment_link",
      method: "POST",
      url: `${apiBase(creds.mode)}/v2/payments/intents/link`,
      headers: { authorization: `Bearer ${creds.config.apiToken}` },
      body: {
        // BobPay prices in rand. Cents are exact integers, so this is the one conversion.
        amount: Number((order.totalCents / 100).toFixed(2)),
        email: o?.email ?? "",
        mobile_number: o?.phone ?? "",
        custom_payment_id: payment.id,
        item_name: `Order ${order.number}`,
        item_description: `Born Again Collective order ${order.number}`,
        notify_url: webhookUrl("bobpay"),
        success_url: urls.success,
        pending_url: urls.success,
        cancel_url: urls.cancel,
        is_one_time_payment_link: true,
      },
      timeoutMs: 20_000,
      correlationId: order.number,
    }).catch((err: Error) => ({
      ok: false,
      status: 0,
      data: { message: err.message } as LinkResponse,
      text: "",
    }));
    const url = res.data?.url ?? res.data?.short_url;
    if (!res.ok || !url) {
      await markIntegrationResult(
        db,
        "bobpay",
        `Payment link could not be created (HTTP ${res.status || "no answer"})`,
      );
      throw new PaymentUnavailableError("BobPay did not open. Please try again or choose another method.");
    }
    await db
      .update(schema.payments)
      .set({
        checkoutId: res.data.uuid ?? (res.data.id ? String(res.data.id) : null),
        redirectUrl: url,
        updatedAt: new Date(),
      })
      .where(eq(schema.payments.id, payment.id));
    await markIntegrationResult(db, "bobpay", null);
    return url;
  },
});

export interface BobPayNotification {
  id?: number;
  uuid?: string;
  payment_id?: number;
  custom_payment_id?: string;
  amount?: number;
  paid_amount?: number;
  status?: string;
  payment_method?: string;
  email?: string;
  mobile_number?: string;
  item_name?: string;
  item_description?: string;
  notify_url?: string;
  success_url?: string;
  pending_url?: string;
  cancel_url?: string;
  signature?: string;
  is_test?: boolean;
}

/** Go's url.QueryEscape, which BobPay hashes over. */
function queryEscape(value: string): string {
  return encodeURIComponent(value)
    .replace(/%20/g, "+")
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** BobPay's documented MD5 signature. Exported for tests. */
export function bobPaySignature(p: BobPayNotification, accountCode: string, passphrase: string): string {
  const pairs = [
    `recipient_account_code=${queryEscape(accountCode)}`,
    `custom_payment_id=${queryEscape(p.custom_payment_id ?? "")}`,
    `email=${queryEscape(p.email ?? "")}`,
    `mobile_number=${queryEscape(p.mobile_number ?? "")}`,
    `amount=${Number(p.amount ?? 0).toFixed(2)}`,
    `item_name=${queryEscape(p.item_name ?? "")}`,
    `item_description=${queryEscape(p.item_description ?? "")}`,
    `notify_url=${queryEscape(p.notify_url ?? "")}`,
    `success_url=${queryEscape(p.success_url ?? "")}`,
    `pending_url=${queryEscape(p.pending_url ?? "")}`,
    `cancel_url=${queryEscape(p.cancel_url ?? "")}`,
  ];
  return createHash("md5")
    .update(`${pairs.join("&")}&passphrase=${passphrase}`)
    .digest("hex");
}

export function bobPayStatus(status: string | undefined): "complete" | "cancelled" | "failed" | "pending" {
  switch (status) {
    case "paid":
      return "complete";
    case "canceled":
    case "cancelled":
    case "deleted":
      return "cancelled";
    case "failed":
    case "chargeback":
      return "failed";
    default:
      return "pending";
  }
}

function allowedIps(creds: IntegrationCredentials): string[] {
  const custom = (creds.config.notifyIps ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return custom.length ? custom : [...SOURCE_IPS[creds.mode]];
}

registerWebhookSource({
  source: "bobpay",
  async verify(db, d) {
    const creds = await getStoredCredentials(db, "bobpay");
    if (!creds?.config.apiToken) throw new WebhookRejected("BobPay is not set up");

    // 1. Source address.
    const ip = (d.sourceIp ?? "").replace(/^::ffff:/, "");
    if (!allowedIps(creds).includes(ip))
      throw new WebhookRejected(`Not from a BobPay address (${ip || "unknown"})`);

    let p: BobPayNotification;
    try {
      p = JSON.parse(d.body) as BobPayNotification;
    } catch {
      throw new WebhookRejected("Body is not JSON");
    }
    if (!p.custom_payment_id || !/^[0-9a-f-]{36}$/i.test(p.custom_payment_id))
      throw new WebhookRejected("No payment id we recognise");
    if (creds.mode === "live" && p.is_test)
      throw new WebhookRejected("Test notification while BobPay is live");

    // Signature: logged, not enforced (see the note at the top of this file).
    if (creds.config.accountCode && creds.config.passphrase) {
      const expected = bobPaySignature(p, creds.config.accountCode, creds.config.passphrase);
      if ((p.signature ?? "").toLowerCase() !== expected) {
        logger.warn(
          { paymentId: p.custom_payment_id, signed: Boolean(p.signature) },
          "bobpay signature mismatch (not enforced)",
        );
        if (p.signature)
          await recordSystemEvent(
            db,
            "warning",
            "webhook.bobpay",
            "BobPay notification signature did not match",
            {
              paymentId: p.custom_payment_id,
              note: "Accepted on BobPay's own confirmation. Check the passphrase in Integrations.",
            },
          );
      }
    }

    // 2. BobPay confirms the notification. A network failure is "try again", not "rejected".
    const res = await callApi(db, {
      integration: "bobpay",
      operation: "validate_notification",
      method: "POST",
      url: `${apiBase(creds.mode)}/v2/payments/intents/validate`,
      headers: { authorization: `Bearer ${creds.config.apiToken}`, "content-type": "application/json" },
      rawBody: d.body,
      timeoutMs: 15_000,
    });
    if (!res.ok) {
      if (res.status >= 500) throw new Error(`BobPay validation answered ${res.status}`);
      throw new WebhookRejected(`BobPay did not confirm this notification (HTTP ${res.status})`);
    }

    const status = bobPayStatus(p.status);
    const paymentId = p.custom_payment_id;
    return {
      eventId: `${p.uuid ?? p.id ?? paymentId}:${p.status ?? "unknown"}`,
      async apply(tx) {
        const [payment] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId));
        if (payment?.provider !== "bobpay") {
          await recordSystemEvent(
            tx,
            "warning",
            "webhook.bobpay",
            "BobPay notification for a payment we do not know",
            {
              paymentId,
            },
          );
          return "No matching payment";
        }
        if (status === "complete") {
          const paid = p.paid_amount ?? p.amount ?? 0;
          const result = await markOrderPaid(tx, payment.orderId, {
            method: "bobpay",
            amountCents: Math.round(Number(paid) * 100),
            providerRef: p.uuid ?? (p.id ? String(p.id) : null),
            paymentId: payment.id,
            raw: { status: p.status, method: p.payment_method, uuid: p.uuid, paid_amount: p.paid_amount },
          });
          return `Order ${result.replace("_", " ")}`;
        }
        if (status === "cancelled" || status === "failed") {
          if (payment.status === "pending")
            await tx
              .update(schema.payments)
              .set({
                status: status === "failed" ? "failed" : "cancelled",
                failureReason: `BobPay: ${p.status}`,
                updatedAt: new Date(),
              })
              .where(eq(schema.payments.id, payment.id));
          if (p.status === "chargeback")
            await recordSystemEvent(tx, "error", "payments", "BobPay reported a chargeback", {
              orderId: payment.orderId,
            });
          await addOrderEvent(tx, payment.orderId, `payment_${status}`, `BobPay payment ${p.status}`);
          return `Payment ${p.status}`;
        }
        return `Ignored status ${p.status ?? "none"}`;
      },
    };
  },
});
