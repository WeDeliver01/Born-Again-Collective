"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { actorFor, ReauthRequiredError, requireAdmin, requireRecentAuth } from "@/server/auth/admin";
import { logger } from "@/server/logger";
import { formToSettingValue, settingFields } from "@/server/settings/fields";
import { isSensitiveSetting, isSettingKey, settingDefinitions } from "@/server/settings/registry";
import { SettingConflictError, SettingValidationError, updateSetting } from "@/server/settings/service";

export type SaveSettingResult =
  | { status: "saved"; version: number; message: string }
  | { status: "reauth" }
  | { status: "error"; message: string; fieldErrors?: Record<string, string> };

export async function saveSettingAction(
  key: string,
  version: number,
  form: FormData,
): Promise<SaveSettingResult> {
  if (!isSettingKey(key)) return { status: "error", message: "Unknown setting" };
  let admin: Awaited<ReturnType<typeof requireAdmin>>;
  try {
    admin = isSensitiveSetting(key) ? await requireRecentAuth() : await requireAdmin();
  } catch (err) {
    if (err instanceof ReauthRequiredError) return { status: "reauth" };
    throw err;
  }
  const value = formToSettingValue(settingFields[key], form);
  try {
    const db = getDb();
    const actor = await actorFor(admin);
    const saved = await db.transaction((tx) => updateSetting(tx, actor, key, value, version));
    // Settings shape the storefront (theme, profile) as well as the admin.
    revalidatePath("/", "layout");
    return { status: "saved", version: saved.version, message: `${settingDefinitions[key].label} saved.` };
  } catch (err) {
    if (err instanceof SettingValidationError) {
      const fieldErrors: Record<string, string> = {};
      for (const i of err.issues) fieldErrors[i.path] = i.message;
      return { status: "error", message: "Some values need attention.", fieldErrors };
    }
    if (err instanceof SettingConflictError) return { status: "error", message: err.message };
    logger.error({ err, key }, "saving setting failed");
    return { status: "error", message: "Could not save. The error has been logged." };
  }
}
