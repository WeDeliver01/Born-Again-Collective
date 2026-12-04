import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { env } from "@/env";
import { type Actor, audit } from "@/server/audit";
import { callApi } from "@/server/integrations/http";
import {
  getIntegrationCredentials,
  getStoredCredentials,
  markIntegrationResult,
  saveIntegration,
} from "@/server/integrations/service";
import { logger } from "@/server/logger";
import { orderUrl } from "@/server/orders/context";
import { addOrderEvent } from "@/server/orders/events";
import { markOrderPaid } from "@/server/orders/lifecycle";
import { recordSystemEvent } from "@/server/system-events";
import { PaymentUnavailableError, paymentAttempt, registerGateway, returnUrls } from "./gateways";
import { failRefund, finalizeRefund, registerRefundProvider } from "./refunds";
import { registerWebhookSource, WebhookRejected, webhookUrl } from "./webhooks";

/**
 * Yoco hosted checkout.
 *
 * We create a checkout with the secret key and send the customer to Yoco. Yoco then calls
 * /api/webhooks/yoco; the order is paid only when that call carries a valid signature. The
 * customer's return to the success link changes nothing.
 *
 * Contract, from Yoco's published API (developer.yoco.com):
 * - POST /api/checkouts with an Idempotency-Key header
 * - webhooks signed Svix style: webhook-id, webhook-timestamp, webhook-signature headers, HMAC
 *   SHA-256 over "id.timestamp.body" with the base64 key after "whsec_"
 * - POST /api/checkouts/{id}/refund for refunds (confirm on a live order before relying on it)
 * - POST /api/webhooks to register our endpoint, which returns the signing secret
 */
export const YOCO_API = "https://payments.yoco.com/api";
/** The name our webhook is registered under at Yoco. */
const WEBHOOK_NAME = "born-again-collective";
const SIGNATURE_WINDOW_SECONDS = 300;

interface YocoCheckout {
  id?: string;
  redirectUrl?: string;
  status?: string;
}

registerGateway({
  method: "yoco",
  async start(db, order) {
    const creds = await getIntegrationCredentials(db, "yoco");
    if (!creds?.config.secretKey)
      throw new PaymentUnavailableError(
        "Card payments are not available right now. Please choose another method.",
      );
    const payment = await paymentAttempt(db, order, "yoco", creds.mode);
    const urls = returnUrls(orderUrl(order));
    const res = await callApi<YocoCheckout>(db, {
      integration: "yoco",
      operation: "create_checkout",
      method: "POST",
      url: `${YOCO_API}/checkouts`,
      headers: { authorization: `Bearer ${creds.config.secretKey}`, "idempotency-key": payment.id },
      body: {
        amount: order.totalCents,
        currency: "ZAR",
        successUrl: urls.success,
        cancelUrl: urls.cancel,
        failureUrl: urls.cancel,
        externalId: order.number,
        metadata: { orderId: order.orderId, orderNumber: order.number, paymentId: payment.id },
      },
      correlationId: order.number,
    }).catch((err: Error) => ({ ok: false, status: 0, data: {} as YocoCheckout, text: err.message }));
    if (!res.ok || !res.data?.redirectUrl) {
      await markIntegrationResult(
        db,
        "yoco",
        `Checkout could not be created (HTTP ${res.status || "no answer"})`,
      );
      throw new PaymentUnavailableError(
        "Card payments did not open. Please try again or choose another method.",
      );
    }
    await db
      .update(schema.payments)
      .set({ checkoutId: res.data.id ?? null, redirectUrl: res.data.redirectUrl, updatedAt: new Date() })
      .where(eq(schema.payments.id, payment.id));
    await markIntegrationResult(db, "yoco", null);
    return res.data.redirectUrl;
  },
});

/** Check a Svix-style signature. Pure, so it can be tested without a network or database. */
export function verifyYocoSignature(
  secret: string,
  headers: Record<string, string>,
  body: string,
  opts: { now?: number; ignoreAge?: boolean } = {},
): { id: string } {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const signature = headers["webhook-signature"];
  if (!id || !timestamp || !signature) throw new WebhookRejected("Missing signature headers");
  const age = Math.abs((opts.now ?? Date.now()) / 1000 - Number(timestamp));
  if (!opts.ignoreAge && (!Number.isFinite(age) || age > SIGNATURE_WINDOW_SECONDS))
    throw new WebhookRejected("Timestamp outside the five minute window");
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  // The header may hold several versioned signatures: "v1,<sig> v1,<sig>".
  const offered = signature
    .split(" ")
    .map((part) => part.split(",").pop() ?? "")
    .filter(Boolean);
  const ok = offered.some((candidate) => {
    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!ok) throw new WebhookRejected("Signature does not match");
  return { id };
}

interface YocoEvent {
  id?: string;
  type?: string;
  payload?: {
    id?: string;
    amount?: number;
    currency?: string;
    status?: string;
    mode?: "live" | "test";
    refundId?: string;
    metadata?: { checkoutId?: string; paymentId?: string; orderId?: string; orderNumber?: string };
  };
}

async function findPayment(db: DbOrTx, meta: NonNullable<YocoEvent["payload"]>["metadata"]) {
  const T = schema;
  if (meta?.paymentId && /^[0-9a-f-]{36}$/i.test(meta.paymentId)) {
    const [p] = await db.select().from(T.payments).where(eq(T.payments.id, meta.paymentId));
    if (p) return p;
  }
  if (meta?.checkoutId) {
    const [p] = await db
      .select()
      .from(T.payments)
      .where(and(eq(T.payments.checkoutId, meta.checkoutId), eq(T.payments.provider, "yoco")));
    if (p) return p;
  }
  return null;
}

registerWebhookSource({
  source: "yoco",
  async verify(db, d) {
    const creds = await getStoredCredentials(db, "yoco");
    const secret = creds?.config.webhookSecret;
    if (!secret) throw new WebhookRejected("Yoco webhook secret is not set");
    const { id } = verifyYocoSignature(secret, d.headers, d.body, { ignoreAge: d.replay });
    let event: YocoEvent;
    try {
      event = JSON.parse(d.body) as YocoEvent;
    } catch {
      throw new WebhookRejected("Body is not JSON");
    }
    const data = event.payload ?? {};
    if (creds.mode === "live" && data.mode === "test")
      throw new WebhookRejected("Test mode event while Yoco is set to live");

    return {
      eventId: event.id ?? id,
      async apply(tx) {
        const type = event.type ?? "";
        if (type.startsWith("refund.")) return applyRefundEvent(tx, type, data);
        const payment = await findPayment(tx, data.metadata);
        if (!payment) {
          await recordSystemEvent(tx, "warning", "webhook.yoco", "Yoco event for a payment we do not know", {
            type,
            checkoutId: data.metadata?.checkoutId ?? null,
          });
          return "No matching payment";
        }
        if (payment.provider !== "yoco") return "Payment is not a Yoco payment; ignored";
        if (type === "payment.succeeded" || data.status === "succeeded") {
          if (data.currency && data.currency !== "ZAR") {
            await addOrderEvent(
              tx,
              payment.orderId,
              "payment_currency",
              `Yoco reported currency ${data.currency}`,
            );
            return "Wrong currency";
          }
          const result = await markOrderPaid(tx, payment.orderId, {
            method: "yoco",
            amountCents: Math.round(Number(data.amount ?? 0)),
            providerRef: data.id ?? null,
            paymentId: payment.id,
            raw: { eventId: event.id, type, paymentId: data.id, mode: data.mode },
          });
          return `Order ${result.replace("_", " ")}`;
        }
        if (type === "payment.failed" || data.status === "failed") {
          if (payment.status === "pending")
            await tx
              .update(schema.payments)
              .set({ status: "failed", failureReason: "Declined at Yoco", updatedAt: new Date() })
              .where(eq(schema.payments.id, payment.id));
          await addOrderEvent(tx, payment.orderId, "payment_failed", "Card payment was declined at Yoco");
          return "Payment failed";
        }
        return `Ignored ${type || "event"}`;
      },
    };
  },
});

async function applyRefundEvent(
  tx: DbOrTx,
  type: string,
  data: NonNullable<YocoEvent["payload"]>,
): Promise<string> {
  const T = schema;
  const ref = data.refundId ?? data.id;
  const [refund] = ref ? await tx.select().from(T.refunds).where(eq(T.refunds.providerRef, ref)) : [];
  if (!refund) return `No matching refund for ${type}`;
  if (type === "refund.succeeded") {
    if (refund.status === "pending") await finalizeRefund(tx, refund.id);
    return "Refund confirmed";
  }
  if (type === "refund.failed") {
    if (refund.status === "pending") await failRefund(tx, refund.id, "Yoco reported the refund failed");
    else
      await recordSystemEvent(
        tx,
        "error",
        "webhook.yoco",
        "Yoco says a refund failed after it was recorded",
        {
          refundId: refund.id,
          orderId: refund.orderId,
        },
      );
    return "Refund failed";
  }
  return `Ignored ${type}`;
}

registerRefundProvider({
  method: "yoco",
  async refund(db, payment, amountCents, refundId) {
    if (!payment.checkoutId)
      throw new PaymentUnavailableError("This Yoco payment has no checkout id to refund.");
    const creds = await getStoredCredentials(db, "yoco");
    if (!creds?.config.secretKey) throw new PaymentUnavailableError("Yoco is not set up.");
    const res = await callApi<{ id?: string; refundId?: string; status?: string; message?: string }>(db, {
      integration: "yoco",
      operation: "refund",
      method: "POST",
      url: `${YOCO_API}/checkouts/${encodeURIComponent(payment.checkoutId)}/refund`,
      headers: { authorization: `Bearer ${creds.config.secretKey}`, "idempotency-key": refundId },
      body: { amount: amountCents, metadata: { refundId } },
    });
    if (!res.ok || res.data?.status === "failed") {
      const why = res.data?.message ?? `HTTP ${res.status}`;
      await markIntegrationResult(db, "yoco", `Refund failed: ${why}`);
      throw new PaymentUnavailableError(`Yoco did not accept the refund: ${why}`);
    }
    await markIntegrationResult(db, "yoco", null);
    return {
      providerRef: res.data?.refundId ?? res.data?.id ?? null,
      // Yoco may answer "pending" and confirm with a refund.succeeded webhook.
      status: res.data?.status === "pending" ? "pending" : "succeeded",
    };
  },
});

/**
 * Register our endpoint with Yoco and save the signing secret it returns. Needs the secret key to
 * be saved first. The caller has already asked the admin to confirm their password.
 */
export async function registerYocoWebhook(db: DbOrTx, actor: Actor): Promise<string> {
  const creds = await getStoredCredentials(db, "yoco");
  if (!creds?.config.secretKey) throw new PaymentUnavailableError("Save the Yoco secret key first.");
  const url = webhookUrl("yoco");
  if (!url.startsWith("https://"))
    throw new PaymentUnavailableError(`Yoco needs an https address. APP_URL is ${env().APP_URL}.`);
  const res = await callApi<{ id?: string; secret?: string; message?: string }>(db, {
    integration: "yoco",
    operation: "register_webhook",
    method: "POST",
    url: `${YOCO_API}/webhooks`,
    headers: { authorization: `Bearer ${creds.config.secretKey}` },
    body: { name: WEBHOOK_NAME, url },
  });
  if (!res.ok || !res.data?.secret) {
    const why = res.data?.message ?? `HTTP ${res.status}`;
    await markIntegrationResult(db, "yoco", `Webhook registration failed: ${why}`);
    throw new PaymentUnavailableError(`Yoco did not register the webhook: ${why}`);
  }
  const { secretKey: _k, webhookSecret: _w, ...publicConfig } = creds.config;
  await saveIntegration(db, actor, "yoco", {
    enabled: creds.enabled,
    mode: creds.mode,
    publicConfig,
    secrets: { webhookSecret: res.data.secret },
  });
  await audit(db, actor, {
    action: "integration.webhook_registered",
    entityType: "integration",
    entityId: "yoco",
    after: { url, webhookId: res.data.id ?? null },
  });
  await removeOldYocoWebhooks(db, creds.config.secretKey, res.data.id);
  return url;
}

/**
 * After a new registration (for example when the store moves to its real domain), remove our earlier
 * registrations so Yoco stops posting to the old address with a secret we no longer hold. Only
 * entries with our name are touched. Best effort: the new webhook already works if this fails.
 */
async function removeOldYocoWebhooks(db: DbOrTx, secretKey: string, keepId: string | undefined) {
  if (!keepId) return;
  const auth = { authorization: `Bearer ${secretKey}` };
  try {
    const list = await callApi<unknown>(db, {
      integration: "yoco",
      operation: "list_webhooks",
      method: "GET",
      url: `${YOCO_API}/webhooks`,
      headers: auth,
    });
    if (!list.ok) return;
    const d = list.data as { subscriptions?: unknown; data?: unknown } | unknown[] | null;
    const items = (Array.isArray(d) ? d : (d?.subscriptions ?? d?.data ?? [])) as {
      id?: string;
      name?: string;
    }[];
    if (!Array.isArray(items)) return;
    for (const w of items) {
      if (!w?.id || w.id === keepId || w.name !== WEBHOOK_NAME) continue;
      const del = await callApi(db, {
        integration: "yoco",
        operation: "delete_webhook",
        method: "DELETE",
        url: `${YOCO_API}/webhooks/${encodeURIComponent(w.id)}`,
        headers: auth,
      });
      if (!del.ok) logger.warn({ webhookId: w.id, status: del.status }, "old Yoco webhook not removed");
    }
  } catch (err) {
    logger.warn({ err }, "could not tidy old Yoco webhooks");
  }
}
