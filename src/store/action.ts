import "server-only";
import { getDb, type Tx } from "@/db/client";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { enforceLimit, type LimitName } from "@/server/rate-limit";

import type { StoreState } from "./action-state";

export type { StoreState };

/** Run a storefront mutation in a transaction, showing customers only messages written for them. */
export async function runStore(
  fn: (tx: Tx) => Promise<string | StoreState | undefined>,
): Promise<StoreState> {
  try {
    const r = await getDb().transaction(fn);
    if (typeof r === "object") return { ...r, at: Date.now() };
    return { ok: true, message: r ?? "Done", at: Date.now() };
  } catch (err) {
    if (isUserError(err))
      return { ok: false, message: err.message, fieldErrors: err.fieldErrors, at: Date.now() };
    logger.error({ err }, "store action failed");
    return { ok: false, message: "Something went wrong on our side. Please try again.", at: Date.now() };
  }
}

/** Count an attempt at a public action; returns the message to show when over the limit. */
export async function limitStore(name: LimitName): Promise<StoreState | null> {
  try {
    await enforceLimit(name);
    return null;
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message, at: Date.now() };
    throw err;
  }
}
