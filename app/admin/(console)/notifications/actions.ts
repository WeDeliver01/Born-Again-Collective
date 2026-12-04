"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, bool, runAdmin, str } from "@/admin/action";
import { getDb } from "@/db/client";
import { env } from "@/env";
import { requireAdmin } from "@/server/auth/admin";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import {
  resetTemplate,
  saveTemplate,
  sendTestTemplate,
  setTemplateEnabled,
} from "@/server/notifications/admin";

function refresh(key: string) {
  revalidatePath("/admin/notifications");
  revalidatePath(`/admin/notifications/${key}`);
}

export async function saveTemplateAction(key: string, _: ActionState, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await saveTemplate(tx, actor, key, {
      subject: str(form, "subject"),
      body: String(form.get("body") ?? ""),
      enabled: bool(form, "enabled"),
    });
    return "Saved. New emails use this wording.";
  });
  refresh(key);
  return r;
}

export async function toggleTemplateAction(key: string, enabled: boolean, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await setTemplateEnabled(tx, actor, key, enabled);
    return enabled ? "Switched on." : "Switched off.";
  });
  refresh(key);
  return r;
}

export async function resetTemplateAction(key: string, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await resetTemplate(tx, actor, key);
    return {
      ok: true,
      message: "Back to the default wording.",
      redirect: `/admin/notifications/${key}?reset=1`,
    };
  });
  refresh(key);
  return r;
}

/** Not in a transaction: the log row must survive a failed send so the owner can see why. */
export async function testTemplateAction(key: string, _: ActionState): Promise<ActionState> {
  await requireAdmin();
  try {
    const to = await sendTestTemplate(getDb(), key, env().APP_URL);
    refresh(key);
    return { ok: true, message: `Sent to ${to}.`, at: Date.now() };
  } catch (err) {
    refresh(key);
    if (isUserError(err)) return { ok: false, message: err.message, at: Date.now() };
    logger.error({ err }, "test email failed");
    return { ok: false, message: "Something went wrong. The error has been logged.", at: Date.now() };
  }
}
