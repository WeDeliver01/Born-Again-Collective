import "server-only";
import type { Tx } from "@/db/client";
import { getDb } from "@/db/client";
import type { Actor } from "@/server/audit";
import { type AdminSession, actorFor, requireAdmin } from "@/server/auth/admin";
import { invalidateAll } from "@/server/cache";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";

export interface ActionState {
  ok: boolean;
  message: string;
  fieldErrors?: Record<string, string>;
  /** Bumped on every result so the form can react to repeated identical results. */
  at?: number;
  redirect?: string;
}

export const idle: ActionState = { ok: false, message: "" };

/**
 * Run an admin mutation: check the admin, open a transaction, map known errors to a message the
 * form can show, and log anything unexpected without leaking details to the page.
 */
export async function runAdmin(
  fn: (ctx: { tx: Tx; actor: Actor; admin: AdminSession }) => Promise<string | ActionState | undefined>,
): Promise<ActionState> {
  const admin = await requireAdmin();
  const actor = await actorFor(admin);
  try {
    const result = await getDb().transaction((tx) => fn({ tx, actor, admin }));
    // The page re-renders straight after this; it must show the change, not a cached copy.
    // Other processes hear about it from the database (see src/server/cache).
    invalidateAll();
    if (typeof result === "object") return { ...result, at: Date.now() };
    return { ok: true, message: result ?? "Saved.", at: Date.now() };
  } catch (err) {
    if (isUserError(err)) {
      return { ok: false, message: err.message, fieldErrors: err.fieldErrors, at: Date.now() };
    }
    logger.error({ err }, "admin action failed");
    return { ok: false, message: "Something went wrong. The error has been logged.", at: Date.now() };
  }
}

export function num(form: FormData, name: string): number {
  const raw = String(form.get(name) ?? "").trim();
  return raw === "" ? Number.NaN : Number(raw);
}

export function str(form: FormData, name: string): string {
  return String(form.get(name) ?? "").trim();
}

export function bool(form: FormData, name: string): boolean {
  return form.get(name) === "on" || form.get(name) === "true";
}
