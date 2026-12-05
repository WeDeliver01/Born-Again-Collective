import "server-only";
import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { type DbOrTx, getDb, schema } from "@/db/client";
import { UserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { clientIp } from "@/server/request-ip";

/**
 * Limits on public actions, per client IP. These guard against guessing (order lookup, coupon
 * codes), holding stock with junk orders, and running up courier API calls. They are security
 * limits rather than business rules, so they live here and not in Business rules. Generous enough
 * that a real shopper never meets them.
 */
export const LIMITS = {
  trackOrder: { max: 10, windowSeconds: 15 * 60 },
  applyCoupon: { max: 20, windowSeconds: 15 * 60 },
  placeOrder: { max: 10, windowSeconds: 15 * 60 },
  retryPayment: { max: 15, windowSeconds: 15 * 60 },
  deliveryOptions: { max: 40, windowSeconds: 10 * 60 },
  lockerSearch: { max: 120, windowSeconds: 10 * 60 },
  saveContact: { max: 60, windowSeconds: 10 * 60 },
  addToCart: { max: 120, windowSeconds: 10 * 60 },
  requestQuote: { max: 5, windowSeconds: 60 * 60 },
  submitReview: { max: 10, windowSeconds: 60 * 60 },
  analyticsEvent: { max: 120, windowSeconds: 60 },
  orderStatus: { max: 150, windowSeconds: 10 * 60 },
} as const;

export type LimitName = keyof typeof LIMITS;

export interface LimitResult {
  ok: boolean;
  count: number;
  retryAfterSeconds: number;
}

/** Count one attempt against `name` for `subject` (usually an IP) and say whether it is allowed. */
export async function hitLimit(
  db: DbOrTx,
  name: LimitName,
  subject: string,
  now = new Date(),
): Promise<LimitResult> {
  const { max, windowSeconds } = LIMITS[name];
  const windowMs = windowSeconds * 1_000;
  const start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const key = `${name}:${subject}`;
  const [row] = await db
    .insert(schema.rateLimits)
    .values({ key, windowStart: start, count: 1 })
    .onConflictDoUpdate({
      target: schema.rateLimits.key,
      set: {
        count: sql`CASE WHEN ${schema.rateLimits.windowStart} = excluded.window_start THEN ${schema.rateLimits.count} + 1 ELSE 1 END`,
        windowStart: sql`excluded.window_start`,
      },
    })
    .returning({ count: schema.rateLimits.count });
  const count = row?.count ?? 1;
  return {
    ok: count <= max,
    count,
    retryAfterSeconds: Math.max(1, Math.ceil((start.getTime() + windowMs - now.getTime()) / 1_000)),
  };
}

export function tooManyMessage(retryAfterSeconds: number): string {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return `Too many attempts. Please wait ${minutes === 1 ? "a minute" : `${minutes} minutes`} and try again.`;
}

/** The calling request's IP, or a shared bucket when there is none (local development). */
export async function requestSubject(): Promise<string> {
  return clientIp(await headers()) ?? "unknown";
}

/**
 * For server actions: count the attempt outside any transaction (so failed attempts count too)
 * and throw a UserError when over the limit. A database problem here never blocks a customer.
 */
export async function enforceLimit(name: LimitName): Promise<void> {
  let result: LimitResult;
  try {
    result = await hitLimit(getDb(), name, await requestSubject());
  } catch (err) {
    logger.warn({ err, name }, "rate limit check failed");
    return;
  }
  if (!result.ok) {
    logger.warn({ name, count: result.count }, "rate limited");
    throw new UserError(tooManyMessage(result.retryAfterSeconds));
  }
}
