import "server-only";
import { and, desc, eq, exists, gt, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import { type Db, type DbOrTx, schema } from "@/db/client";
import { env } from "@/env";
import { type CartView, loadCart } from "@/server/cart/service";
import { signLink, verifyLink } from "@/server/crypto/links";
import { enqueue } from "@/server/jobs/queue";
import { whatsappReady } from "@/server/messaging/whatsapp";
import { escapeHtml } from "@/server/notifications/templates";
import type { SettingValue } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { formatMoney } from "@/ui/format";

const T = schema;

/**
 * Abandoned bag reminders. A bag qualifies once it has an email address (typed at checkout) and
 * items, and has been left alone for the configured time. Reminders stop when the customer orders,
 * opts out, or the bag is too old. Unpaid card checkouts that expire reopen their bag, so they are
 * reminded too.
 */

/** Links in reminder emails. Signed, so a bag id alone does not open someone's bag. */
export function cartLinks(cartId: string) {
  const t = signLink("cart", cartId);
  return {
    cartUrl: `${env().APP_URL}/cart/recover/${cartId}?t=${t}`,
    optOutUrl: `${env().APP_URL}/cart/stop/${cartId}?t=${t}`,
  };
}

export function validCartLink(cartId: string, token: string | null) {
  return verifyLink("cart", cartId, token);
}

/** True when this email has placed an order (not cancelled) since the time given. */
export async function hasOrderedSince(db: DbOrTx, email: string, since: Date): Promise<boolean> {
  const [row] = await db
    .select({ id: T.orders.id })
    .from(T.orders)
    .where(
      and(
        sql`lower(${T.orders.email}) = ${email.toLowerCase()}`,
        gte(T.orders.createdAt, since),
        ne(T.orders.status, "cancelled"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

function summaryBlocks(cart: CartView) {
  const top = cart.lines.filter((l) => !l.parentId);
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin:8px 0 20px">${top
    .map((l) => {
      const variant = l.variantTitle && l.variantTitle !== "Default" ? l.variantTitle : "";
      const total =
        l.lineTotalCents +
        cart.lines.filter((c) => c.parentId === l.id).reduce((s, c) => s + c.lineTotalCents, 0);
      return `<tr><td style="padding:10px 0;border-top:1px solid #e5e5ea">${escapeHtml(l.productTitle)} × ${l.quantity}${variant ? `<div style="font-size:13px;color:#6e6e73">${escapeHtml(variant)}</div>` : ""}</td><td style="padding:10px 0;border-top:1px solid #e5e5ea;text-align:right;vertical-align:top">${formatMoney(total)}</td></tr>`;
    })
    .join(
      "",
    )}<tr><td style="padding:10px 0;border-top:1px solid #e5e5ea;font-weight:600">Subtotal</td><td style="padding:10px 0;border-top:1px solid #e5e5ea;text-align:right;font-weight:600">${formatMoney(cart.totals.subtotalCents - cart.totals.discountCents)}</td></tr></table>`;
  const text = [
    ...top.map(
      (l) =>
        `${l.productTitle}${l.variantTitle && l.variantTitle !== "Default" ? ` (${l.variantTitle})` : ""} x ${l.quantity}`,
    ),
    `Subtotal: ${formatMoney(cart.totals.subtotalCents - cart.totals.discountCents)}`,
  ].join("\n");
  return { html, text };
}

/** A bag that may still be reminded about, or null. Checked again when each message is sent. */
async function remindableCart(db: DbOrTx, cartId: string) {
  const [cart] = await db.select().from(T.carts).where(eq(T.carts.id, cartId));
  if (cart?.status !== "active" || cart.recoveryOptOut || !cart.email) return null;
  if (await hasOrderedSince(db, cart.email, cart.lastActivityAt)) return null;
  const view = await loadCart(db, cartId);
  if (!view?.lines.length) return null;
  return { cart, view };
}

/** Variables for an abandoned bag email, worked out when it is sent. */
export async function cartEmailContext(db: DbOrTx, cartId: string) {
  const found = await remindableCart(db, cartId);
  if (!found) return null;
  const { cart, view } = found;
  const summary = summaryBlocks(view);
  return {
    to: cart.email,
    vars: { firstName: cart.firstName || "there", ...cartLinks(cartId), cartSummary: summary.html },
    textBlocks: { cartSummary: summary.text },
  };
}

/** Parameters for the abandoned bag WhatsApp template: first name, link. */
export async function cartWhatsAppMessage(db: DbOrTx, cartId: string) {
  const found = await remindableCart(db, cartId);
  if (!found?.cart.whatsappOptIn || !found.cart.phone) return null;
  return {
    phone: found.cart.phone,
    params: [found.cart.firstName || "there", cartLinks(cartId).cartUrl],
    relatedType: "cart",
    relatedId: cartId,
  };
}

type Rules = SettingValue<"recovery.abandoned_cart">;

/** Queue whatever reminders are due for one bag. Runs in its own transaction with the bag locked. */
async function remindCart(tx: DbOrTx, cartId: string, rules: Rules, whatsapp: boolean, now: Date) {
  const [cart] = await tx
    .select()
    .from(T.carts)
    .where(eq(T.carts.id, cartId))
    .for("update", { skipLocked: true });
  if (cart?.status !== "active" || cart.recoveryOptOut || !cart.email) return 0;
  const delays = [...rules.emailDelaysMinutes].sort((a, b) => a - b);
  if (await hasOrderedSince(tx, cart.email, cart.lastActivityAt)) {
    // Bought another way: never remind about this bag again.
    await tx
      .update(T.carts)
      .set({ recoveryStage: delays.length, recoveryWhatsappAt: cart.recoveryWhatsappAt ?? now })
      .where(eq(T.carts.id, cartId));
    return 0;
  }
  const idle = (now.getTime() - cart.lastActivityAt.getTime()) / 60_000;
  const due = delays.filter((d) => d <= idle).length;
  let sent = 0;
  const changes: Partial<typeof T.carts.$inferInsert> = {};
  if (due > cart.recoveryStage) {
    // If the worker was down and several are due, send only the latest one.
    const template = due === 1 ? "abandoned_cart_1" : "abandoned_cart_2";
    await enqueue(
      tx,
      "notify.email",
      { template, cartId },
      { dedupeKey: `cart-reminder:${cartId}:email:${due}` },
    );
    changes.recoveryStage = due;
    sent++;
  }
  if (
    whatsapp &&
    cart.whatsappOptIn &&
    cart.phone &&
    !cart.recoveryWhatsappAt &&
    idle >= rules.whatsappDelayMinutes
  ) {
    await enqueue(
      tx,
      "notify.whatsapp",
      { kind: "abandoned_cart", cartId },
      { dedupeKey: `cart-reminder:${cartId}:whatsapp` },
    );
    changes.recoveryWhatsappAt = now;
    sent++;
  }
  if (sent)
    await tx
      .update(T.carts)
      .set({ ...changes, recoveryLastSentAt: now })
      .where(eq(T.carts.id, cartId));
  return sent;
}

/** Job "carts.recovery_sweep": find bags with a reminder due. Returns how many were queued. */
export async function recoverySweep(db: Db, now = new Date()): Promise<number> {
  const rules = await getSetting(db, "recovery.abandoned_cart");
  if (!rules.enabled) return 0;
  const whatsapp = rules.whatsappEnabled && (await whatsappReady(db, "abandoned_cart"));
  const delays = [...rules.emailDelaysMinutes, ...(whatsapp ? [rules.whatsappDelayMinutes] : [])];
  if (!delays.length) return 0;
  // A day past the last reminder, a bag is no longer worth a message (and a newly enabled rule
  // does not email every old bag in the database).
  const horizon = new Date(now.getTime() - (Math.max(...delays) + 24 * 60) * 60_000);
  const earliest = new Date(now.getTime() - Math.min(...delays) * 60_000);
  const pendingWork = whatsapp
    ? sql`(${T.carts.recoveryStage} < ${rules.emailDelaysMinutes.length} OR (${T.carts.whatsappOptIn} AND ${T.carts.recoveryWhatsappAt} IS NULL))`
    : sql`${T.carts.recoveryStage} < ${rules.emailDelaysMinutes.length}`;
  const candidates = await db
    .select({ id: T.carts.id })
    .from(T.carts)
    .where(
      and(
        eq(T.carts.status, "active"),
        eq(T.carts.recoveryOptOut, false),
        ne(T.carts.email, ""),
        lte(T.carts.lastActivityAt, earliest),
        gt(T.carts.lastActivityAt, horizon),
        pendingWork,
        exists(db.select({ x: sql`1` }).from(T.cartLines).where(eq(T.cartLines.cartId, T.carts.id))),
      ),
    )
    .orderBy(T.carts.lastActivityAt)
    .limit(200);
  let queued = 0;
  for (const c of candidates)
    queued += await db.transaction((tx) => remindCart(tx, c.id, rules, whatsapp, now));
  return queued;
}

/**
 * An unpaid card checkout expired: put its bag back so the customer finds it again (the bag cookie
 * still points at it) and so it can be reminded about from when they reached checkout.
 */
export async function reopenCartAfterExpiry(db: DbOrTx, orderId: string, checkoutAt: Date) {
  await db
    .update(T.carts)
    .set({ status: "active", convertedOrderId: null, lastActivityAt: checkoutAt })
    .where(and(eq(T.carts.convertedOrderId, orderId), eq(T.carts.status, "converted")));
}

/** "Stop these reminders" link. Returns false for a bad link. */
export async function stopCartReminders(db: DbOrTx, cartId: string, token: string | null): Promise<boolean> {
  if (!validCartLink(cartId, token)) return false;
  await db.update(T.carts).set({ recoveryOptOut: true }).where(eq(T.carts.id, cartId));
  return true;
}

/* Admin */

export type CartFilter = "open" | "reminded" | "recovered" | "stopped";

/** Headline numbers for the last `days` days. */
export async function recoveryOverview(db: DbOrTx, days = 30, now = new Date()) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const hasLines = exists(
    db.select({ x: sql`1` }).from(T.cartLines).where(eq(T.cartLines.cartId, T.carts.id)),
  );
  const [[abandoned], [reminded], [recovered]] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(T.carts)
      .where(
        and(
          ne(T.carts.email, ""),
          gte(T.carts.lastActivityAt, since),
          sql`(${T.carts.status} = 'active' OR ${T.carts.recoveryLastSentAt} IS NOT NULL)`,
          hasLines,
        ),
      ),
    db.select({ n: sql<number>`count(*)::int` }).from(T.carts).where(gte(T.carts.recoveryLastSentAt, since)),
    db
      .select({
        n: sql<number>`count(*)::int`,
        cents: sql<number>`coalesce(sum(${T.orders.totalCents}), 0)::int`,
      })
      .from(T.carts)
      .innerJoin(T.orders, eq(T.orders.id, T.carts.convertedOrderId))
      .where(
        and(
          eq(T.carts.status, "converted"),
          gte(T.carts.recoveryLastSentAt, since),
          sql`${T.carts.recoveryLastSentAt} < ${T.orders.createdAt}`,
          inArray(T.orders.paymentStatus, ["paid", "partially_refunded"]),
        ),
      ),
  ]);
  return {
    abandoned: abandoned?.n ?? 0,
    reminded: reminded?.n ?? 0,
    recovered: recovered?.n ?? 0,
    recoveredCents: recovered?.cents ?? 0,
  };
}

/** Bags with contact details, newest first, with a list-price value and what was sent. */
export async function listAbandonedCarts(db: DbOrTx, filter: CartFilter = "open", limit = 50) {
  const where =
    filter === "recovered"
      ? and(eq(T.carts.status, "converted"), isNotNull(T.carts.recoveryLastSentAt))
      : filter === "stopped"
        ? and(eq(T.carts.recoveryOptOut, true), ne(T.carts.email, ""))
        : filter === "reminded"
          ? and(eq(T.carts.status, "active"), isNotNull(T.carts.recoveryLastSentAt))
          : and(eq(T.carts.status, "active"), ne(T.carts.email, ""));
  const carts = await db
    .select({
      c: T.carts,
      orderNumber: T.orders.number,
      orderTotalCents: T.orders.totalCents,
      orderPaid: T.orders.paymentStatus,
      orderAt: T.orders.createdAt,
    })
    .from(T.carts)
    .leftJoin(T.orders, eq(T.orders.id, T.carts.convertedOrderId))
    .where(
      and(
        where,
        exists(db.select({ x: sql`1` }).from(T.cartLines).where(eq(T.cartLines.cartId, T.carts.id))),
      ),
    )
    .orderBy(desc(T.carts.lastActivityAt))
    .limit(limit);
  const ids = carts.map((r) => r.c.id);
  const lines = ids.length
    ? await db
        .select({
          id: T.cartLines.id,
          cartId: T.cartLines.cartId,
          parentLineId: T.cartLines.parentLineId,
          quantity: T.cartLines.quantity,
          priceCents: T.variants.priceCents,
          title: T.products.title,
        })
        .from(T.cartLines)
        .innerJoin(T.variants, eq(T.variants.id, T.cartLines.variantId))
        .innerJoin(T.products, eq(T.products.id, T.variants.productId))
        .where(inArray(T.cartLines.cartId, ids))
    : [];
  return carts.map(({ c, ...o }) => {
    const mine = lines.filter((l) => l.cartId === c.id);
    const top = mine.filter((l) => !l.parentLineId);
    const value = mine.reduce((sum, l) => {
      const parent = l.parentLineId ? mine.find((p) => p.id === l.parentLineId) : null;
      return sum + l.priceCents * l.quantity * (parent?.quantity ?? 1);
    }, 0);
    return {
      id: c.id,
      email: c.email,
      firstName: c.firstName,
      phone: c.phone,
      whatsappOptIn: c.whatsappOptIn,
      status: c.status,
      optOut: c.recoveryOptOut,
      emailsSent: c.recoveryStage,
      whatsappAt: c.recoveryWhatsappAt,
      lastSentAt: c.recoveryLastSentAt,
      lastActivityAt: c.lastActivityAt,
      items: top.reduce((n, l) => n + l.quantity, 0),
      summary: top
        .slice(0, 3)
        .map((l) => l.title)
        .join(", "),
      valueCents: value,
      order:
        o.orderNumber && o.orderAt && c.recoveryLastSentAt && c.recoveryLastSentAt < o.orderAt
          ? { number: o.orderNumber, totalCents: o.orderTotalCents ?? 0, paid: o.orderPaid !== "unpaid" }
          : null,
    };
  });
}
