import { type DbOrTx, schema } from "@/db/client";
import { logger } from "@/server/logger";

export type EventLevel = "info" | "warning" | "error";

/**
 * Record something an operator should see in Logs > System events. Never pass secrets in context.
 * Failures to record are logged, not thrown: reporting a problem must not cause a new one.
 */
export async function recordSystemEvent(
  db: DbOrTx,
  level: EventLevel,
  source: string,
  message: string,
  context?: Record<string, unknown>,
): Promise<void> {
  try {
    await db.insert(schema.systemEvents).values({ level, source, message, context: context ?? null });
  } catch (err) {
    logger.error({ err, source, message }, "failed to record system event");
  }
}
