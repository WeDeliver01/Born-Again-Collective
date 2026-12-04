"use server";

import { revalidatePath } from "next/cache";
import { bool, runAdmin, str } from "@/admin/action";
import { getDb } from "@/db/client";
import { actorFor, ReauthRequiredError, requireRecentAuth } from "@/server/auth/admin";
import { invalidateAll } from "@/server/cache";
import { eraseCustomer } from "@/server/customers/privacy";
import { adminUpdateCustomer, setCustomerNotes } from "@/server/customers/service";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";

export async function saveCustomerAction(id: string, _: unknown, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await adminUpdateCustomer(tx, actor, id, {
      firstName: str(form, "firstName"),
      lastName: str(form, "lastName"),
      phone: str(form, "phone"),
      whatsappOptIn: bool(form, "whatsappOptIn"),
    });
    return "Customer saved.";
  });
  revalidatePath(`/admin/customers/${id}`);
  return r;
}

export async function saveNotesAction(id: string, _: unknown, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await setCustomerNotes(tx, actor, id, str(form, "notes"));
    return "Notes saved.";
  });
  revalidatePath(`/admin/customers/${id}`);
  return r;
}

export type SensitiveResult = { status: "reauth" } | { status: "done" | "error"; message: string };

/** POPIA erasure. Needs a recent sign-in, like changing payment credentials. */
export async function eraseCustomerAction(id: string): Promise<SensitiveResult> {
  let admin: Awaited<ReturnType<typeof requireRecentAuth>>;
  try {
    admin = await requireRecentAuth();
  } catch (err) {
    if (err instanceof ReauthRequiredError) return { status: "reauth" };
    throw err;
  }
  try {
    const actor = await actorFor(admin);
    await getDb().transaction((tx) => eraseCustomer(tx, actor, id, "admin"));
    invalidateAll();
  } catch (err) {
    if (isUserError(err)) return { status: "error", message: err.message };
    logger.error({ err }, "customer erasure failed");
    return { status: "error", message: "Could not erase. The error has been logged." };
  }
  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${id}`);
  return { status: "done", message: "Personal details erased." };
}
