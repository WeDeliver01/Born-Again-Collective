import { eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { type DbOrTx, schema } from "@/db/client";
import { callApi, ProviderError } from "@/server/integrations/http";
import { getIntegrationCredentials, markIntegrationResult } from "@/server/integrations/service";
import { getSetting } from "@/server/settings/service";
import { type Rendered, renderTemplate, templateDef } from "./templates";

export class EmailNotConfiguredError extends Error {}

export interface SentEmail {
  provider: "resend" | "smtp";
  messageId: string | null;
}

/** Send through Resend when it is on, otherwise SMTP. Throws when neither is set up. */
export async function deliverEmail(
  db: DbOrTx,
  to: string,
  msg: Rendered,
  replyTo?: string,
): Promise<SentEmail> {
  const resend = await getIntegrationCredentials(db, "resend");
  if (resend) {
    const from = resend.config.fromName
      ? `${resend.config.fromName} <${resend.config.fromAddress}>`
      : resend.config.fromAddress!;
    const res = await callApi<{ id?: string; message?: string }>(db, {
      integration: "resend",
      operation: "send_email",
      method: "POST",
      url: "https://api.resend.com/emails",
      headers: { authorization: `Bearer ${resend.config.apiKey}` },
      body: {
        from,
        to: [to],
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(replyTo ? { reply_to: replyTo } : {}),
      },
    });
    if (!res.ok) {
      const reason = (res.data as { message?: string })?.message ?? `HTTP ${res.status}`;
      await markIntegrationResult(db, "resend", reason);
      throw new ProviderError(`Resend refused the email: ${reason}`, res.status, res.data);
    }
    await markIntegrationResult(db, "resend", null);
    return { provider: "resend", messageId: res.data?.id ?? null };
  }
  const smtp = await getIntegrationCredentials(db, "smtp");
  if (smtp) {
    const port = Number(smtp.config.port) || 587;
    const transport = nodemailer.createTransport({
      host: smtp.config.host,
      port,
      secure: port === 465,
      auth: { user: smtp.config.username, pass: smtp.config.password },
      connectionTimeout: 15_000,
      socketTimeout: 20_000,
    });
    try {
      const info = await transport.sendMail({
        from: smtp.config.fromName
          ? `"${smtp.config.fromName.replace(/"/g, "")}" <${smtp.config.fromAddress}>`
          : smtp.config.fromAddress,
        to,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        replyTo,
      });
      await markIntegrationResult(db, "smtp", null);
      return { provider: "smtp", messageId: info.messageId ?? null };
    } catch (err) {
      await markIntegrationResult(db, "smtp", err instanceof Error ? err.message : String(err));
      throw err;
    }
  }
  throw new EmailNotConfiguredError(
    "No email provider is switched on. Set up Resend or SMTP in Integrations.",
  );
}

/** The template's current wording: the store owner's version if saved, else the default. */
export async function loadTemplate(db: DbOrTx, key: string) {
  const def = templateDef(key);
  if (!def) throw new Error(`Unknown email template "${key}"`);
  const [row] = await db
    .select()
    .from(schema.notificationTemplates)
    .where(eq(schema.notificationTemplates.key, key));
  return {
    def,
    subject: row?.subject ?? def.subject,
    body: row?.body ?? def.body,
    enabled: row?.enabled ?? true,
    customised: Boolean(row),
  };
}

export async function renderForStore(
  db: DbOrTx,
  t: { subject: string; body: string },
  vars: Record<string, string>,
  textBlocks: Record<string, string> = {},
) {
  const profile = await getSetting(db, "store.profile");
  return renderTemplate(
    t,
    { storeName: profile.name, supportEmail: profile.supportEmail, ...vars },
    profile,
    textBlocks,
  );
}
