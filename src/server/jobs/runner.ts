import type { Db } from "@/db/client";
import { logger } from "@/server/logger";
import { recordSystemEvent } from "@/server/system-events";
import { type ClaimedJob, claimJobs, completeJob, enqueue, failJob, releaseStaleJobs } from "./queue";

export type JobHandler = (payload: unknown, ctx: { db: Db; job: ClaimedJob }) => Promise<void>;

/** A recurring job. The dedupe key per period means several workers enqueue it once. */
export interface Schedule {
  type: string;
  everyMinutes: number;
  payload?: Record<string, unknown>;
}

export interface RunnerOptions {
  db: Db;
  handlers: Record<string, JobHandler>;
  schedules?: Schedule[];
  workerId: string;
  batchSize?: number;
  idleMs?: number;
}

/** Run one claim-and-process pass. Returns how many jobs were processed. */
export async function runOnce(opts: RunnerOptions): Promise<number> {
  const { db, handlers, workerId } = opts;
  const jobs = await claimJobs(db, workerId, opts.batchSize ?? 10);
  for (const job of jobs) {
    const handler = handlers[job.type];
    try {
      if (!handler) throw new Error(`No handler registered for job type "${job.type}"`);
      await handler(job.payload, { db, job });
      await completeJob(db, job.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = await failJob(db, job, message);
      logger.warn(
        { jobId: job.id, type: job.type, attempts: job.attempts, status, err: message },
        "job failed",
      );
      if (status === "dead") {
        await recordSystemEvent(
          db,
          "error",
          "jobs",
          `Job ${job.type} #${job.id} gave up after ${job.attempts} attempts`,
          {
            jobId: job.id,
            error: message,
          },
        );
      }
    }
  }
  return jobs.length;
}

/** Enqueue each schedule that is due in the current period. */
export async function enqueueSchedules(db: Db, schedules: Schedule[], now = new Date()): Promise<void> {
  for (const s of schedules) {
    const period = Math.floor(now.getTime() / (s.everyMinutes * 60_000));
    await enqueue(db, s.type, s.payload ?? {}, { dedupeKey: `schedule:${s.type}:${period}`, maxAttempts: 3 });
  }
}

/** Loop until `signal` aborts. */
export async function runWorker(opts: RunnerOptions, signal: AbortSignal): Promise<void> {
  const idleMs = opts.idleMs ?? 2_000;
  let lastMaintenance = 0;
  while (!signal.aborted) {
    try {
      if (Date.now() - lastMaintenance > 60_000) {
        lastMaintenance = Date.now();
        const released = await releaseStaleJobs(opts.db);
        if (released) logger.warn({ released }, "released stale jobs");
        await enqueueSchedules(opts.db, opts.schedules ?? []);
      }
      const n = await runOnce(opts);
      if (n === 0) await sleep(idleMs, signal);
    } catch (err) {
      logger.error({ err }, "worker loop error");
      await sleep(5_000, signal);
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    });
  });
}
