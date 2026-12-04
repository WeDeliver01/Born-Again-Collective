import "server-only";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { schema } from "@/db/client";

/**
 * Run a critical operation (place an order, open a payment, refund) once per submission.
 *
 * The browser sends a random key with the form, made fresh for each attempt. The first request
 * with a key claims it and runs; a second request with the same key (a double click, a resent
 * request) waits for the first and gets the same answer instead of running again. Only a
 * successful answer is kept: when the first attempt fails, the key is released so the customer
 * can correct the form and try again.
 *
 * This sits on top of the guards inside each operation (the cart row lock, the refundable
 * balance check), which still hold for requests without a key.
 */

export interface Outcome {
  ok: boolean;
  message: string;
}

const CLIENT_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const POLL_MS = 200;

/** The submission key a form sent, or null when it is missing or malformed. */
export function submissionKey(form: FormData): string | null {
  const key = String(form.get("idempotencyKey") ?? "");
  return CLIENT_KEY.test(key) ? key : null;
}

export async function once<T extends Outcome>(
  db: Db,
  /** Scope plus the client key, e.g. `order:<cart id>:<key>`. Null runs without protection. */
  key: string | null,
  run: () => Promise<T>,
  opts: { waitMs?: number; busy?: T } = {},
): Promise<T> {
  if (!key) return run();
  const deadline = Date.now() + (opts.waitMs ?? 45_000);
  for (;;) {
    const claimed = await db
      .insert(schema.idempotencyKeys)
      .values({ key })
      .onConflictDoNothing()
      .returning({ key: schema.idempotencyKeys.key });
    if (claimed.length) return runClaimed(db, key, run);

    // Someone else holds the key: wait for their answer.
    while (Date.now() < deadline) {
      const [row] = await db
        .select({ status: schema.idempotencyKeys.status, result: schema.idempotencyKeys.result })
        .from(schema.idempotencyKeys)
        .where(eq(schema.idempotencyKeys.key, key));
      if (!row) break; // The first attempt failed and let go; try to claim it ourselves.
      if (row.status === "done") return row.result as T;
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    if (Date.now() >= deadline)
      return (
        opts.busy ??
        ({
          ok: false,
          message: "Your first click is still being processed. Please wait a moment and refresh.",
        } as T)
      );
  }
}

async function runClaimed<T extends Outcome>(db: Db, key: string, run: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await run();
  } catch (err) {
    await release(db, key);
    throw err;
  }
  if (result.ok) {
    await db
      .update(schema.idempotencyKeys)
      .set({ status: "done", result })
      .where(eq(schema.idempotencyKeys.key, key));
  } else {
    await release(db, key);
  }
  return result;
}

function release(db: Db, key: string) {
  return db
    .delete(schema.idempotencyKeys)
    .where(and(eq(schema.idempotencyKeys.key, key), eq(schema.idempotencyKeys.status, "running")));
}
