import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@/db/client";
import { env } from "@/env";
import { operandisBackfillJob, operandisOrdersJob, operandisProductsJob } from "@/server/analytics/operandis";
import { whatsappMessage } from "@/server/messaging/messages";
import { whatsappJob } from "@/server/messaging/whatsapp";
import { sendEmailJob } from "@/server/notifications/handler";
import { expireOrder } from "@/server/orders/lifecycle";
import { recoverySweep } from "@/server/recovery/service";
import { getSetting } from "@/server/settings/service";
import { trackOpenPudoShipments } from "@/server/shipping/pudo";
import { enqueue } from "./queue";
import type { JobHandler, Schedule } from "./runner";

/** Delete logs older than the retention set in Business rules > Log retention. */
export const pruneLogs: JobHandler = async (_payload, { db }) => {
  const r = await getSetting(db, "logs.retention");
  await db.execute(
    sql`DELETE FROM audit_log WHERE created_at < now() - make_interval(days => ${r.auditDays})`,
  );
  await db.execute(
    sql`DELETE FROM api_call_log WHERE created_at < now() - make_interval(days => ${r.apiCallDays})`,
  );
  await db.execute(
    sql`DELETE FROM webhook_inbox WHERE received_at < now() - make_interval(days => ${r.webhookDays})`,
  );
  await db.execute(
    sql`DELETE FROM notifications_log WHERE created_at < now() - make_interval(days => ${r.notificationDays})`,
  );
  await db.execute(
    sql`DELETE FROM jobs WHERE status = 'done' AND completed_at < now() - make_interval(days => ${r.completedJobDays})`,
  );
  await db.execute(sql`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`);
  await db.execute(sql`DELETE FROM idempotency_keys WHERE created_at < now() - interval '1 day'`);
};

const orderPayload = z.object({ orderId: z.uuid() });

/** Cancel one unpaid order when its hold runs out. */
export const expireOrderJob: JobHandler = async (payload, { db }) => {
  const { orderId } = orderPayload.parse(payload);
  await db.transaction((tx) => expireOrder(tx, orderId));
};

/** Safety net for expiry jobs that were lost: cancel any unpaid order past its hold. */
export const expireSweep: JobHandler = async (_payload, { db }) => {
  const due = await db
    .select({ id: schema.orders.id })
    .from(schema.orders)
    .where(
      and(
        eq(schema.orders.paymentStatus, "unpaid"),
        inArray(schema.orders.status, ["pending_payment", "awaiting_eft"]),
        lte(schema.orders.expiresAt, new Date(Date.now() - 5 * 60_000)),
      ),
    )
    .limit(100);
  for (const o of due) await db.transaction((tx) => expireOrder(tx, o.id));
};

/** Ask for a review some days after delivery, unless the order was refunded since. */
export const reviewRequestJob: JobHandler = async (payload, { db }) => {
  const { orderId } = orderPayload.parse(payload);
  const [o] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
  if (
    !o ||
    o.reviewRequestedAt ||
    o.paymentStatus === "refunded" ||
    !["delivered", "collected"].includes(o.status)
  )
    return;
  await db.transaction(async (tx) => {
    await tx
      .update(schema.orders)
      .set({ reviewRequestedAt: new Date() })
      .where(eq(schema.orders.id, orderId));
    await enqueue(
      tx,
      "notify.email",
      {
        template: "review_request",
        orderId,
        vars: { reviewUrl: `${env().APP_URL}/orders/${o.number}/review?t=${o.accessToken}` },
      },
      { dedupeKey: `email:review_request:${orderId}` },
    );
  });
};

/** Check open Pudo shipments that are due a tracking update. */
export const trackSweep: JobHandler = async (_payload, { db }) => {
  await trackOpenPudoShipments(db);
};

/** Queue abandoned bag reminders that are due. */
export const recoverySweepJob: JobHandler = async (_payload, { db }) => {
  await recoverySweep(db);
};

export const handlers: Record<string, JobHandler> = {
  "carts.recovery_sweep": recoverySweepJob,
  "maintenance.prune_logs": pruneLogs,
  "notify.email": sendEmailJob,
  "notify.whatsapp": whatsappJob(whatsappMessage),
  "operandis.backfill": operandisBackfillJob,
  "operandis.orders": operandisOrdersJob,
  "operandis.products": operandisProductsJob,
  "order.expire": expireOrderJob,
  "orders.expire_sweep": expireSweep,
  "reviews.request": reviewRequestJob,
  "shipments.track_sweep": trackSweep,
};

export const schedules: Schedule[] = [
  { type: "carts.recovery_sweep", everyMinutes: 5 },
  { type: "maintenance.prune_logs", everyMinutes: 24 * 60 },
  { type: "operandis.products", everyMinutes: 60 },
  { type: "orders.expire_sweep", everyMinutes: 5 },
  { type: "shipments.track_sweep", everyMinutes: 15 },
];
