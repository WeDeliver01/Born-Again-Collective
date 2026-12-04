import "server-only";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { UserError } from "@/server/errors";
import { getSetting } from "@/server/settings/service";
import { deliverEmail, loadTemplate, renderForStore } from "./email";
import { TEMPLATES, templateDef } from "./templates";

const T = schema;

const SAMPLE_SUMMARY = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 20px"><tr><td style="padding:6px 0">2 × Grace Upon Grace Tee (M, Black)</td><td align="right">R 900.00</td></tr><tr><td style="padding:6px 0">1 × Gift box</td><td align="right">R 650.00</td></tr><tr><td colspan="2" style="border-top:1px solid #e5e5ea;padding-top:8px"></td></tr><tr><td style="padding:4px 0;font-weight:600">Total</td><td align="right" style="font-weight:600">R 1 649.00</td></tr></table>`;
const SAMPLE_EFT = `<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 20px;background:#f5f5f7;border-radius:12px;padding:16px"><tr><td style="padding:2px 16px">Bank: Sample Bank<br>Account: 000 000 0000<br>Reference: ORD-261204-0001</td></tr></table>`;

/** Example values for previews and test sends. Never real customer data. */
export function sampleVars(appUrl: string): {
  vars: Record<string, string>;
  textBlocks: Record<string, string>;
} {
  return {
    vars: {
      firstName: "Thandi",
      lastName: "Mokoena",
      orderNumber: "ORD-261204-0001",
      orderUrl: `${appUrl}/orders/ORD-261204-0001?t=sample`,
      total: "R 1 649.00",
      orderSummary: SAMPLE_SUMMARY,
      eftDetails: SAMPLE_EFT,
      eftHours: "48",
      deliveryMethod: "The Courier Guy",
      pickupAddress: "12 Example Street, Johannesburg",
      pickupHours: "Mon to Fri, 9:00 to 17:00",
      courierName: "The Courier Guy",
      trackingNumber: "TCG123456",
      trackingUrl: "https://example.com/track/TCG123456",
      deliveryNote: "Signed for at reception.",
      reason: "The item is no longer available.",
      refundAmount: "R 450.00",
      refundNote: "Refunded to your card.",
      paymentMethod: "Yoco",
      adminUrl: `${appUrl}/admin`,
      cartUrl: `${appUrl}/cart`,
      optOutUrl: `${appUrl}/cart/stop/sample`,
      cartSummary: SAMPLE_SUMMARY,
      reviewUrl: `${appUrl}/orders/ORD-261204-0001/review?t=sample`,
      quoteNumber: "QR-261204-0001",
      responseDays: "2",
      name: "Thandi Mokoena",
      organisation: "Grace Fellowship",
      details: "60 tees for our youth camp in March.",
      productTitle: "Grace Upon Grace Tee (M, Black)",
      sku: "GUG-M-BLK",
      available: "3",
    },
    textBlocks: {
      orderSummary:
        "2 x Grace Upon Grace Tee (M, Black)  R 900.00\n1 x Gift box  R 650.00\nTotal  R 1 649.00",
      eftDetails: "Bank: Sample Bank\nAccount: 000 000 0000\nReference: ORD-261204-0001",
      cartSummary: "2 x Grace Upon Grace Tee (M, Black)\n1 x Gift box",
    },
  };
}

const ALWAYS = ["storeName", "supportEmail"];

/** Variables used in the text that this template cannot fill. */
export function unknownVariables(key: string, text: string): string[] {
  const def = templateDef(key);
  if (!def) return [];
  const allowed = new Set([...def.variables, ...ALWAYS]);
  const used = [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]!);
  return [...new Set(used.filter((v) => !allowed.has(v)))];
}

export const templateSchema = z.object({
  subject: z.string().trim().min(1, "Required").max(200),
  body: z.string().trim().min(1, "Required").max(10_000),
  enabled: z.boolean(),
});

export async function listTemplates(db: DbOrTx) {
  const rows = await db.select().from(T.notificationTemplates);
  return TEMPLATES.filter((t) => t.key !== "test").map((def) => {
    const row = rows.find((r) => r.key === def.key);
    return {
      def,
      enabled: row?.enabled ?? true,
      customised: Boolean(row),
      updatedAt: row?.updatedAt ?? null,
    };
  });
}

export async function saveTemplate(
  db: DbOrTx,
  actor: Actor,
  key: string,
  raw: z.input<typeof templateSchema>,
) {
  const def = templateDef(key);
  if (!def || key === "test") throw new UserError("That email was not found.");
  const parsed = templateSchema.safeParse(raw);
  if (!parsed.success)
    throw new UserError(
      "Please check the highlighted fields.",
      Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])),
    );
  const input = parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const f of ["subject", "body"] as const) {
    const bad = unknownVariables(key, input[f]);
    if (bad.length) fieldErrors[f] = `Not available in this email: ${bad.map((b) => `{{${b}}}`).join(", ")}`;
  }
  if (Object.keys(fieldErrors).length) throw new UserError("Some variables cannot be filled.", fieldErrors);
  const before = await loadTemplate(db, key);
  await db
    .insert(T.notificationTemplates)
    .values({ key, ...input, updatedAt: new Date() })
    .onConflictDoUpdate({ target: T.notificationTemplates.key, set: { ...input, updatedAt: new Date() } });
  await audit(db, actor, {
    action: "notification_template.update",
    entityType: "notification_template",
    entityId: key,
    before: { subject: before.subject, body: before.body, enabled: before.enabled },
    after: input,
  });
}

export async function setTemplateEnabled(db: DbOrTx, actor: Actor, key: string, enabled: boolean) {
  const t = await loadTemplate(db, key);
  await db
    .insert(T.notificationTemplates)
    .values({ key, subject: t.subject, body: t.body, enabled, updatedAt: new Date() })
    .onConflictDoUpdate({ target: T.notificationTemplates.key, set: { enabled, updatedAt: new Date() } });
  await audit(db, actor, {
    action: enabled ? "notification_template.enable" : "notification_template.disable",
    entityType: "notification_template",
    entityId: key,
    before: { enabled: t.enabled },
    after: { enabled },
  });
}

export async function resetTemplate(db: DbOrTx, actor: Actor, key: string) {
  const t = await loadTemplate(db, key);
  if (!t.customised) return;
  await db.delete(T.notificationTemplates).where(eq(T.notificationTemplates.key, key));
  await audit(db, actor, {
    action: "notification_template.reset",
    entityType: "notification_template",
    entityId: key,
    before: { subject: t.subject, body: t.body, enabled: t.enabled },
  });
}

export async function previewTemplate(
  db: DbOrTx,
  key: string,
  appUrl: string,
  draft?: { subject: string; body: string },
) {
  const t = draft ?? (await loadTemplate(db, key));
  const { vars, textBlocks } = sampleVars(appUrl);
  return renderForStore(db, t, vars, textBlocks);
}

/** Send the saved version with example data to the store's support email, and log the result. */
/** Send `key` with sample values, to `to` or else the store's support email. Returns the recipient. */
export async function sendTestTemplate(db: DbOrTx, key: string, appUrl: string, to?: string) {
  const profile = await getSetting(db, "store.profile");
  const recipient = to || profile.supportEmail;
  if (!recipient) throw new UserError("Add a support email in Settings first. Test emails go there.");
  const msg = await previewTemplate(db, key, appUrl);
  const subject = `[Test] ${msg.subject}`;
  const [log] = await db
    .insert(T.notificationsLog)
    .values({ channel: "email", template: key, recipient, subject, status: "queued" })
    .returning({ id: T.notificationsLog.id });
  try {
    const sent = await deliverEmail(db, recipient, { ...msg, subject });
    await db
      .update(T.notificationsLog)
      .set({ status: "sent", provider: sent.provider, providerMessageId: sent.messageId, sentAt: new Date() })
      .where(eq(T.notificationsLog.id, log!.id));
    return recipient;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(T.notificationsLog)
      .set({ status: "failed", error: message.slice(0, 1_000) })
      .where(eq(T.notificationsLog.id, log!.id));
    throw new UserError(
      message.startsWith("No email provider") ? message : `The email was not sent: ${message.slice(0, 200)}`,
    );
  }
}

export function recentNotifications(db: DbOrTx, key?: string, limit = 50) {
  const q = db.select().from(T.notificationsLog);
  return (key ? q.where(eq(T.notificationsLog.template, key)) : q)
    .orderBy(desc(T.notificationsLog.createdAt))
    .limit(limit);
}
