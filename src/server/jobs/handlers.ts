import { sql } from "drizzle-orm";
import { getSetting } from "@/server/settings/service";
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
};

export const handlers: Record<string, JobHandler> = {
  "maintenance.prune_logs": pruneLogs,
};

export const schedules: Schedule[] = [{ type: "maintenance.prune_logs", everyMinutes: 24 * 60 }];
