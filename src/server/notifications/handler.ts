import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db/client";
import { env } from "@/env";
import type { JobHandler } from "@/server/jobs/runner";
import { orderEmailContext } from "@/server/orders/context";
import { cartEmailContext } from "@/server/recovery/service";
import { getSetting } from "@/server/settings/service";
import { recordSystemEvent } from "@/server/system-events";
import { deliverEmail, EmailNotConfiguredError, loadTemplate, renderForStore } from "./email";

const payloadSchema = z.object({
  template: z.string(),
  to: z.email().optional(),
  toStaff: z.boolean().optional(),
  orderId: z.uuid().optional(),
  /** Abandoned bag reminders: skipped if the bag was bought or the customer opted out meanwhile. */
  cartId: z.uuid().optional(),
  variantId: z.uuid().optional(),
  vars: z.record(z.string(), z.string()).optional(),
  textBlocks: z.record(z.string(), z.string()).optional(),
  relatedType: z.string().optional(),
  relatedId: z.string().optional(),
});
export type EmailJob = z.infer<typeof payloadSchema>;

/**
 * Job "notify.email": render a template with fresh data and send it. Missing setup is logged and
 * not retried; provider errors are retried with backoff by the job runner.
 */
export const sendEmailJob: JobHandler = async (raw, { db }) => {
  const p = payloadSchema.parse(raw);
  let t = await loadTemplate(db, p.template);
  if (!t.enabled) return;
  const profile = await getSetting(db, "store.profile");
  let vars: Record<string, string> = { ...(p.vars ?? {}) };
  let textBlocks: Record<string, string> = { ...(p.textBlocks ?? {}) };
  let to = p.to;
  let relatedType = p.relatedType;
  let relatedId = p.relatedId;
  if (p.orderId) {
    const ctx = await orderEmailContext(db, p.orderId);
    if (!ctx) return;
    vars = { ...ctx.vars, ...vars };
    textBlocks = { ...ctx.textBlocks, ...textBlocks };
    to ??= ctx.order.email;
    relatedType ??= "order";
    relatedId ??= p.orderId;
  }
  if (p.cartId) {
    const ctx = await cartEmailContext(db, p.cartId);
    if (!ctx) return;
    vars = { ...ctx.vars, ...vars };
    textBlocks = { ...ctx.textBlocks, ...textBlocks };
    to ??= ctx.to;
    relatedType ??= "cart";
    relatedId ??= p.cartId;
    // Every reminder carries a way to stop them, even if the owner edited the link out.
    if (!/\{\{\s*optOutUrl\s*\}\}/.test(t.body))
      t = { ...t, body: `${t.body}\n\nNo more reminders about this bag: {{optOutUrl}}` };
  }
  if (p.variantId) {
    const [row] = await db
      .select({ v: schema.variants, title: schema.products.title, productId: schema.products.id })
      .from(schema.variants)
      .innerJoin(schema.products, eq(schema.products.id, schema.variants.productId))
      .where(eq(schema.variants.id, p.variantId));
    if (row) {
      vars = {
        productTitle: row.v.title === "Default" ? row.title : `${row.title} (${row.v.title})`,
        sku: row.v.sku,
        available: String(row.v.onHand - row.v.reserved),
        adminUrl: `${env().APP_URL}/admin/inventory?q=${encodeURIComponent(row.v.sku)}`,
        ...vars,
      };
    }
  }
  if (p.toStaff) to = profile.supportEmail;
  if (!to) {
    if (p.toStaff)
      await recordSystemEvent(
        db,
        "warning",
        "email",
        `Staff email "${p.template}" not sent: no support email in Settings`,
      );
    return;
  }
  const msg = await renderForStore(db, t, vars, textBlocks);
  const [log] = await db
    .insert(schema.notificationsLog)
    .values({
      channel: "email",
      template: p.template,
      recipient: to,
      subject: msg.subject,
      status: "queued",
      relatedType: relatedType ?? null,
      relatedId: relatedId ?? null,
    })
    .returning({ id: schema.notificationsLog.id });
  try {
    const sent = await deliverEmail(db, to, msg, p.toStaff ? undefined : profile.supportEmail || undefined);
    await db
      .update(schema.notificationsLog)
      .set({ status: "sent", provider: sent.provider, providerMessageId: sent.messageId, sentAt: new Date() })
      .where(eq(schema.notificationsLog.id, log!.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(schema.notificationsLog)
      .set({ status: "failed", error: message.slice(0, 1_000) })
      .where(eq(schema.notificationsLog.id, log!.id));
    if (err instanceof EmailNotConfiguredError) {
      await recordSystemEvent(db, "warning", "email", message, { template: p.template });
      return;
    }
    throw err;
  }
};
