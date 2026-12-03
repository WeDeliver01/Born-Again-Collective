"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { audit } from "@/server/audit";
import { actorFor, requireAdmin } from "@/server/auth/admin";
import { retryDeadJob } from "@/server/jobs/queue";
import "@/server/payments/register";
import { processInbox } from "@/server/payments/webhooks";

export async function retryJobAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id)) return;
  const actor = await actorFor(admin);
  await getDb().transaction(async (tx) => {
    if (await retryDeadJob(tx, id)) {
      await audit(tx, actor, { action: "job.retried", entityType: "job", entityId: String(id) });
    }
  });
  revalidatePath("/admin/logs");
}

/**
 * Run a stored webhook through verification and processing again, for example after fixing a
 * missing webhook secret. The signature is still checked; only the age window is skipped.
 */
export async function replayWebhookAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id)) return;
  const db = getDb();
  const outcome = await processInbox(db, id, { replay: true });
  await audit(db, await actorFor(admin), {
    action: "webhook.replayed",
    entityType: "webhook",
    entityId: String(id),
    after: { status: outcome.status, note: outcome.note.slice(0, 200) },
  });
  revalidatePath("/admin/logs");
}
