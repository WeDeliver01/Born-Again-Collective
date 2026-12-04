"use server";

import { revalidatePath } from "next/cache";
import { runAdmin, str } from "@/admin/action";
import { getDb } from "@/db/client";
import { actorFor, requireAdmin } from "@/server/auth/admin";
import { invalidateAll } from "@/server/cache";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { deleteReview, moderateReview, replyToReview } from "@/server/reviews/service";

function refresh() {
  revalidatePath("/admin/reviews");
  revalidatePath("/products/[slug]", "page");
}

export async function moderateAction(id: string, status: "approved" | "rejected", _: unknown) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await moderateReview(tx, actor, id, status);
    return status === "approved" ? "Published." : "Hidden.";
  });
  refresh();
  return r;
}

export async function replyAction(id: string, _: unknown, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await replyToReview(tx, actor, id, str(form, "reply"));
    return "Reply saved.";
  });
  refresh();
  return r;
}

export async function deleteReviewAction(id: string, _: unknown) {
  const admin = await requireAdmin();
  const actor = await actorFor(admin);
  try {
    const cleanup = await getDb().transaction((tx) => deleteReview(tx, actor, id));
    invalidateAll();
    await cleanup().catch((err) => logger.warn({ err }, "review photo files not removed"));
  } catch (err) {
    if (isUserError(err)) return { ok: false, message: err.message, at: Date.now() };
    logger.error({ err }, "review delete failed");
    return { ok: false, message: "Something went wrong. The error has been logged.", at: Date.now() };
  }
  refresh();
  return { ok: true, message: "Deleted.", at: Date.now() };
}
