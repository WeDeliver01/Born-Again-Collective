"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { audit } from "@/server/audit";
import { actorFor, requireAdmin } from "@/server/auth/admin";
import { retryDeadJob } from "@/server/jobs/queue";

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
