import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { backoffSeconds, claimJobs, enqueue, releaseStaleJobs, retryDeadJob } from "@/server/jobs/queue";
import { enqueueSchedules, runOnce } from "@/server/jobs/runner";
import { resetTables, testDb } from "./helpers";

const db = testDb();

describe("job queue", () => {
  beforeEach(() => resetTables(db, ["jobs", "system_events"]));

  it("runs a job and marks it done", async () => {
    const seen: unknown[] = [];
    await enqueue(db, "test.echo", { n: 1 });
    const n = await runOnce({
      db,
      workerId: "w1",
      handlers: { "test.echo": async (p) => void seen.push(p) },
    });
    expect(n).toBe(1);
    expect(seen).toEqual([{ n: 1 }]);
    const [job] = await db.select().from(schema.jobs);
    expect(job?.status).toBe("done");
  });

  it("does not run jobs before their time", async () => {
    await enqueue(db, "test.later", {}, { runAt: new Date(Date.now() + 60_000) });
    expect(await claimJobs(db, "w1", 10)).toHaveLength(0);
  });

  it("deduplicates by business key", async () => {
    expect(await enqueue(db, "order.expire", { id: 1 }, { dedupeKey: "order.expire:1" })).not.toBeNull();
    expect(await enqueue(db, "order.expire", { id: 1 }, { dedupeKey: "order.expire:1" })).toBeNull();
    expect(await db.select().from(schema.jobs)).toHaveLength(1);
  });

  it("only exists if the surrounding transaction commits", async () => {
    await expect(
      db.transaction(async (tx) => {
        await enqueue(tx, "test.rollback", {});
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.select().from(schema.jobs)).toHaveLength(0);
  });

  it("never gives the same job to two workers", async () => {
    for (let i = 0; i < 20; i++) await enqueue(db, "test.many", { i });
    const [a, b, c] = await Promise.all([
      claimJobs(db, "a", 10),
      claimJobs(db, "b", 10),
      claimJobs(db, "c", 10),
    ]);
    const ids = [...a!, ...b!, ...c!].map((j) => j.id);
    expect(ids).toHaveLength(20);
    expect(new Set(ids).size).toBe(20);
  });

  it("retries with backoff, then dead-letters and raises a system event", async () => {
    await db.insert(schema.jobs).values({ type: "test.fail", payload: {}, maxAttempts: 2 });
    const handlers = { "test.fail": async () => Promise.reject(new Error("courier down")) };

    await runOnce({ db, workerId: "w", handlers });
    let [job] = await db.select().from(schema.jobs);
    expect(job?.status).toBe("pending");
    expect(job?.lastError).toBe("courier down");
    expect(job!.runAt.getTime()).toBeGreaterThan(Date.now() + 20_000);

    await db.update(schema.jobs).set({ runAt: new Date() });
    await runOnce({ db, workerId: "w", handlers });
    [job] = await db.select().from(schema.jobs);
    expect(job?.status).toBe("dead");
    const events = await db.select().from(schema.systemEvents);
    expect(events[0]?.message).toMatch(/gave up after 2 attempts/);

    expect(await retryDeadJob(db, job!.id)).toBe(true);
    [job] = await db.select().from(schema.jobs);
    expect(job?.status).toBe("pending");
    expect(job?.attempts).toBe(0);
  });

  it("fails jobs with no handler rather than losing them", async () => {
    await enqueue(db, "test.unknown", {}, { maxAttempts: 1 });
    await runOnce({ db, workerId: "w", handlers: {} });
    const [job] = await db.select().from(schema.jobs);
    expect(job?.status).toBe("dead");
    expect(job?.lastError).toMatch(/No handler/);
  });

  it("returns jobs held by a dead worker", async () => {
    const id = await enqueue(db, "test.stale", {});
    await db.execute(
      sql`UPDATE jobs SET status='running', locked_at = now() - interval '30 minutes' WHERE id = ${id}`,
    );
    expect(await releaseStaleJobs(db, 10)).toBe(1);
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id!));
    expect(job?.status).toBe("pending");
  });

  it("enqueues each schedule once per period, however many workers try", async () => {
    const s = [{ type: "maintenance.prune_logs", everyMinutes: 60 }];
    const now = new Date("2026-12-03T10:15:00Z");
    await Promise.all([
      enqueueSchedules(db, s, now),
      enqueueSchedules(db, s, now),
      enqueueSchedules(db, s, now),
    ]);
    expect(await db.select().from(schema.jobs)).toHaveLength(1);
    await enqueueSchedules(db, s, new Date("2026-12-03T11:15:00Z"));
    expect(await db.select().from(schema.jobs)).toHaveLength(2);
  });

  it("backs off exponentially up to an hour", () => {
    expect([1, 2, 3, 10].map(backoffSeconds)).toEqual([30, 60, 120, 3600]);
  });
});
