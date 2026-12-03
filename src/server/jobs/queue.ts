import { sql } from "drizzle-orm";
import { type Db, type DbOrTx, schema } from "@/db/client";

export interface EnqueueOptions {
  runAt?: Date;
  /** Same key twice is a no-op: one business fact, one job. */
  dedupeKey?: string;
  maxAttempts?: number;
}

export interface ClaimedJob {
  id: number;
  type: string;
  payload: unknown;
  attempts: number;
  maxAttempts: number;
}

/**
 * Add a job. Pass the open transaction of the change that needs it, so the job exists if and only
 * if that change commits. Returns the job id, or null when a job with the same dedupe key exists.
 */
export async function enqueue(
  db: DbOrTx,
  type: string,
  payload: Record<string, unknown> = {},
  opts: EnqueueOptions = {},
): Promise<number | null> {
  const [row] = await db
    .insert(schema.jobs)
    .values({
      type,
      payload,
      runAt: opts.runAt ?? new Date(),
      dedupeKey: opts.dedupeKey ?? null,
      maxAttempts: opts.maxAttempts ?? 8,
    })
    .onConflictDoNothing({ target: schema.jobs.dedupeKey })
    .returning({ id: schema.jobs.id });
  return row?.id ?? null;
}

/**
 * Claim up to `limit` due jobs. SKIP LOCKED lets several workers run side by side without ever
 * taking the same job.
 */
export async function claimJobs(db: Db, workerId: string, limit: number): Promise<ClaimedJob[]> {
  const rows = await db.execute<{
    id: string;
    type: string;
    payload: unknown;
    attempts: number;
    max_attempts: number;
  }>(sql`
    UPDATE jobs SET status = 'running', locked_at = now(), locked_by = ${workerId}, attempts = attempts + 1
    WHERE id IN (
      SELECT id FROM jobs
      WHERE status = 'pending' AND run_at <= now()
      ORDER BY run_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT ${limit}
    )
    RETURNING id, type, payload, attempts, max_attempts
  `);
  return rows.map((r) => ({
    id: Number(r.id),
    type: r.type,
    payload: r.payload,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
  }));
}

export async function completeJob(db: Db, id: number): Promise<void> {
  await db.execute(
    sql`UPDATE jobs SET status = 'done', completed_at = now(), locked_at = NULL, last_error = NULL WHERE id = ${id}`,
  );
}

/** Exponential backoff: 30 s, 1 min, 2 min ... capped at 1 hour. */
export function backoffSeconds(attempts: number): number {
  return Math.min(30 * 2 ** Math.max(0, attempts - 1), 3_600);
}

/** Record a failure: retry later, or dead-letter when attempts are used up. Returns the new status. */
export async function failJob(db: Db, job: ClaimedJob, error: string): Promise<"pending" | "dead"> {
  const dead = job.attempts >= job.maxAttempts;
  const delay = backoffSeconds(job.attempts);
  await db.execute(sql`
    UPDATE jobs SET
      status = ${dead ? "dead" : "pending"},
      last_error = ${error.slice(0, 2_000)},
      locked_at = NULL,
      locked_by = NULL,
      run_at = CASE WHEN ${dead} THEN run_at ELSE now() + make_interval(secs => ${delay}) END
    WHERE id = ${job.id}
  `);
  return dead ? "dead" : "pending";
}

/** Put jobs back when a worker died mid-job. A job running longer than `staleMinutes` is presumed lost. */
export async function releaseStaleJobs(db: Db, staleMinutes = 10): Promise<number> {
  const rows = await db.execute(sql`
    UPDATE jobs SET status = 'pending', locked_at = NULL, locked_by = NULL
    WHERE status = 'running' AND locked_at < now() - make_interval(mins => ${staleMinutes})
    RETURNING id
  `);
  return rows.length;
}

/** Re-arm a dead job from the admin. */
export async function retryDeadJob(db: DbOrTx, id: number): Promise<boolean> {
  const rows = await db.execute(sql`
    UPDATE jobs SET status = 'pending', run_at = now(), attempts = 0, last_error = NULL
    WHERE id = ${id} AND status = 'dead' RETURNING id
  `);
  return rows.length > 0;
}
