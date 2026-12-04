import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { callApi } from "@/server/integrations/http";
import {
  getIntegrationCredentials,
  getStoredCredentials,
  markIntegrationResult,
} from "@/server/integrations/service";
import type { JobHandler } from "@/server/jobs/runner";
import { registerWebhookSource, WebhookRejected } from "@/server/payments/webhooks";
import { recordSystemEvent } from "@/server/system-events";

const T = schema;

/**
 * WhatsApp through Meta's Cloud API. Messages to customers outside a conversation they started
 * must use a template Meta has approved, so the store owner names the templates in Integrations
 * and we only fill in the numbered parameters. Nothing is sent to anyone who did not opt in.
 */

const DEFAULT_VERSION = "v23.0";

/** A South African or international number as WhatsApp wants it: digits only, country code first. */
export function whatsappNumber(phone: string): string | null {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return null;
  if (trimmed.startsWith("+") || trimmed.startsWith("00")) {
    const intl = trimmed.startsWith("00") ? digits.slice(2) : digits;
    return intl.length >= 10 && intl.length <= 15 ? intl : null;
  }
  if (digits.length === 10 && digits.startsWith("0")) return `27${digits.slice(1)}`;
  if (digits.length === 11 && digits.startsWith("27")) return digits;
  return null;
}

export class WhatsAppNotConfiguredError extends Error {}

export type WhatsAppKind = "abandoned_cart" | "order_shipped";
const TEMPLATE_FIELD: Record<WhatsAppKind, "abandonedCartTemplate" | "shippedTemplate"> = {
  abandoned_cart: "abandonedCartTemplate",
  order_shipped: "shippedTemplate",
};

/** Whether WhatsApp is on and has an approved template for this kind of message. */
export async function whatsappReady(db: DbOrTx, kind: WhatsAppKind): Promise<boolean> {
  const creds = await getIntegrationCredentials(db, "whatsapp");
  return Boolean(creds?.config[TEMPLATE_FIELD[kind]]?.trim());
}

/** Send one template message and log it. Throws on provider errors so the job is retried. */
export async function sendWhatsAppTemplate(
  db: DbOrTx,
  input: {
    kind: WhatsAppKind;
    phone: string;
    params: string[];
    relatedType?: string;
    relatedId?: string;
  },
): Promise<{ messageId: string }> {
  const creds = await getIntegrationCredentials(db, "whatsapp");
  const template = creds?.config[TEMPLATE_FIELD[input.kind]]?.trim();
  if (!creds || !template)
    throw new WhatsAppNotConfiguredError(`WhatsApp ${input.kind} template is not set up`);
  const to = whatsappNumber(input.phone);
  if (!to) throw new WhatsAppNotConfiguredError(`"${input.phone}" is not a valid mobile number`);
  const [log] = await db
    .insert(T.notificationsLog)
    .values({
      channel: "whatsapp",
      template: input.kind,
      recipient: to,
      subject: template,
      status: "queued",
      relatedType: input.relatedType ?? null,
      relatedId: input.relatedId ?? null,
    })
    .returning({ id: T.notificationsLog.id });
  const version = creds.config.apiVersion?.trim() || DEFAULT_VERSION;
  try {
    const res = await callApi<{ messages?: { id: string }[]; error?: { message?: string } }>(db, {
      integration: "whatsapp",
      operation: `send ${input.kind}`,
      method: "POST",
      url: `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(creds.config.phoneNumberId ?? "")}/messages`,
      headers: { authorization: `Bearer ${creds.config.accessToken}` },
      body: {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: template,
          language: { code: creds.config.templateLanguage?.trim() || "en" },
          components: [
            {
              type: "body",
              parameters: input.params.map((text) => ({ type: "text", text: text.slice(0, 1_000) || "-" })),
            },
          ],
        },
      },
    });
    const messageId = res.data?.messages?.[0]?.id;
    if (!res.ok || !messageId) {
      const reason = res.data?.error?.message ?? `HTTP ${res.status}`;
      throw new Error(`WhatsApp refused the message: ${reason}`);
    }
    await db
      .update(T.notificationsLog)
      .set({ status: "sent", provider: "whatsapp", providerMessageId: messageId, sentAt: new Date() })
      .where(eq(T.notificationsLog.id, log!.id));
    await markIntegrationResult(db, "whatsapp", null);
    return { messageId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(T.notificationsLog)
      .set({ status: "failed", error: message.slice(0, 1_000) })
      .where(eq(T.notificationsLog.id, log!.id));
    await markIntegrationResult(db, "whatsapp", message);
    throw err;
  }
}

/* Inbound: replies and delivery statuses. */

interface MetaPayload {
  entry?: {
    changes?: {
      field?: string;
      value?: {
        messages?: {
          id: string;
          from: string;
          type: string;
          text?: { body?: string };
          button?: { text?: string };
        }[];
        statuses?: { id: string; status: string; errors?: { title?: string; message?: string }[] }[];
      };
    }[];
  }[];
}

const STOP_WORDS = /^\s*(stop|unsubscribe|opt[\s-]?out|cancel|stop all)\s*[.!]*\s*$/i;

/** Opt a number out everywhere we hold it: customers (with proof in consents) and open bags. */
export async function optOutWhatsApp(db: DbOrTx, from: string): Promise<number> {
  const digits = from.replace(/\D/g, "");
  if (digits.length < 10) return 0;
  const forms = [digits, digits.startsWith("27") ? `0${digits.slice(2)}` : digits];
  const phoneDigits = sql`regexp_replace(${T.customers.phone}, '[^0-9]', '', 'g')`;
  const customers = await db
    .update(T.customers)
    .set({ whatsappOptIn: false, updatedAt: new Date() })
    .where(and(eq(T.customers.whatsappOptIn, true), inArray(phoneDigits, forms)))
    .returning({ id: T.customers.id });
  if (customers.length)
    await db.insert(T.consents).values(
      customers.map((c) => ({
        customerId: c.id,
        kind: "whatsapp" as const,
        granted: false,
        source: "whatsapp",
      })),
    );
  await db
    .update(T.carts)
    .set({ whatsappOptIn: false })
    .where(
      and(
        eq(T.carts.whatsappOptIn, true),
        inArray(sql`regexp_replace(${T.carts.phone}, '[^0-9]', '', 'g')`, forms),
      ),
    );
  return customers.length;
}

function validSignature(body: string, header: string | undefined, secret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

registerWebhookSource({
  source: "whatsapp",
  async verify(db, d) {
    const creds = await getStoredCredentials(db, "whatsapp");
    const secret = creds?.config.appSecret;
    if (!secret) throw new WebhookRejected("No WhatsApp app secret is set");
    if (!validSignature(d.body, d.headers["x-hub-signature-256"], secret))
      throw new WebhookRejected("Signature does not match");
    let payload: MetaPayload;
    try {
      payload = JSON.parse(d.body) as MetaPayload;
    } catch {
      throw new WebhookRejected("Body is not JSON");
    }
    const values = (payload.entry ?? []).flatMap((e) => e.changes ?? []).map((c) => c.value ?? {});
    const messages = values.flatMap((v) => v.messages ?? []);
    const statuses = values.flatMap((v) => v.statuses ?? []);
    const eventId =
      messages[0]?.id ??
      (statuses[0]
        ? `${statuses[0].id}:${statuses[0].status}`
        : createHash("sha256").update(d.body).digest("hex"));
    return {
      eventId,
      async apply(tx) {
        const notes: string[] = [];
        for (const m of messages) {
          const text = m.text?.body ?? m.button?.text ?? "";
          if (STOP_WORDS.test(text)) {
            const n = await optOutWhatsApp(tx, m.from);
            notes.push(`Opted out ${m.from.slice(0, -4)}•••• (${n} customer${n === 1 ? "" : "s"})`);
          }
        }
        for (const s of statuses.filter((x) => x.status === "failed")) {
          const reason = s.errors?.[0]?.message ?? s.errors?.[0]?.title ?? "Delivery failed";
          await tx
            .update(T.notificationsLog)
            .set({ status: "failed", error: reason.slice(0, 1_000) })
            .where(
              and(eq(T.notificationsLog.channel, "whatsapp"), eq(T.notificationsLog.providerMessageId, s.id)),
            );
          notes.push(`Message failed: ${reason}`);
        }
        return notes.join("; ");
      },
    };
  },
});

/** Meta's one-time webhook check: echo the challenge when the verify token matches. */
export async function verifySubscription(db: DbOrTx, params: URLSearchParams): Promise<string | null> {
  if (params.get("hub.mode") !== "subscribe") return null;
  const creds = await getStoredCredentials(db, "whatsapp");
  const expected = creds?.config.verifyToken;
  const given = params.get("hub.verify_token") ?? "";
  if (!expected || given.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return null;
  return params.get("hub.challenge");
}

/* Job */

const payloadSchema = z.object({
  kind: z.enum(["abandoned_cart", "order_shipped"]),
  cartId: z.uuid().optional(),
  orderId: z.uuid().optional(),
  params: z.array(z.string()).optional(),
});

export type WhatsAppParamsBuilder = (
  db: DbOrTx,
  p: z.infer<typeof payloadSchema>,
) => Promise<{ phone: string; params: string[]; relatedType: string; relatedId: string } | null>;

/**
 * Job "notify.whatsapp". The recipient and parameters are worked out when the job runs, so a bag
 * that was bought or a customer who opted out in the meantime gets nothing.
 */
export function whatsappJob(build: WhatsAppParamsBuilder): JobHandler {
  return async (raw, { db }) => {
    const p = payloadSchema.parse(raw);
    const msg = await build(db, p);
    if (!msg) return;
    try {
      await sendWhatsAppTemplate(db, { kind: p.kind, ...msg });
    } catch (err) {
      if (err instanceof WhatsAppNotConfiguredError) {
        await recordSystemEvent(db, "warning", "whatsapp", err.message, { kind: p.kind });
        return;
      }
      throw err;
    }
  };
}
