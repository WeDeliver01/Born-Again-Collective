"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { actorFor, ReauthRequiredError, requireRecentAuth } from "@/server/auth/admin";
import { invalidateAll } from "@/server/cache";
import { isUserError } from "@/server/errors";
import { getIntegration } from "@/server/integrations/registry";
import { IntegrationInputError, saveIntegration } from "@/server/integrations/service";
import { logger } from "@/server/logger";
import { registerYocoWebhook } from "@/server/payments/yoco";

export type SaveIntegrationResult =
  | { status: "saved"; message: string }
  | { status: "reauth" }
  | { status: "error"; message: string; fieldErrors?: Record<string, string> };

/**
 * Save one integration's settings and credentials. Always requires a recent sign-in: whoever
 * controls these keys controls where the money goes.
 */
export async function saveIntegrationAction(key: string, form: FormData): Promise<SaveIntegrationResult> {
  const def = getIntegration(key);
  if (!def) return { status: "error", message: "Unknown integration" };
  let admin: Awaited<ReturnType<typeof requireRecentAuth>>;
  try {
    admin = await requireRecentAuth();
  } catch (err) {
    if (err instanceof ReauthRequiredError) return { status: "reauth" };
    throw err;
  }

  const publicConfig: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  const clearSecrets: string[] = [];
  for (const f of def.fields) {
    const value = String(form.get(f.name) ?? "");
    if (f.secret) {
      secrets[f.name] = value;
      if (form.get(`clear:${f.name}`) === "on") clearSecrets.push(f.name);
    } else publicConfig[f.name] = value;
  }
  const mode = form.get("mode") === "sandbox" ? "sandbox" : "live";

  try {
    const db = getDb();
    const actor = await actorFor(admin);
    await db.transaction((tx) =>
      saveIntegration(tx, actor, key, {
        enabled: form.get("enabled") === "on",
        mode,
        publicConfig,
        secrets,
        clearSecrets,
      }),
    );
    invalidateAll();
  } catch (err) {
    if (err instanceof IntegrationInputError) {
      return { status: "error", message: err.message, fieldErrors: err.fieldErrors };
    }
    logger.error({ err, integration: key }, "saving integration failed");
    return { status: "error", message: "Could not save. The error has been logged." };
  }
  revalidatePath("/admin/integrations");
  revalidatePath("/admin");
  return { status: "saved", message: `${def.name} saved.` };
}

/** Register our webhook endpoint with Yoco and store the signing secret. Needs a recent sign-in. */
export async function registerYocoWebhookAction(): Promise<SaveIntegrationResult> {
  let admin: Awaited<ReturnType<typeof requireRecentAuth>>;
  try {
    admin = await requireRecentAuth();
  } catch (err) {
    if (err instanceof ReauthRequiredError) return { status: "reauth" };
    throw err;
  }
  try {
    const actor = await actorFor(admin);
    const url = await getDb().transaction((tx) => registerYocoWebhook(tx, actor));
    invalidateAll();
    revalidatePath("/admin/integrations");
    return { status: "saved", message: `Registered ${url} and saved the signing secret.` };
  } catch (err) {
    if (isUserError(err)) return { status: "error", message: err.message };
    logger.error({ err }, "yoco webhook registration failed");
    return { status: "error", message: "Could not register the webhook. The error has been logged." };
  }
}
