"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, bool, num, runAdmin, str } from "@/admin/action";
import { deletePackaging, savePackaging } from "@/server/shipping/packaging-admin";

const cm = (form: FormData, name: string) => Math.round(num(form, name) * 10);

export async function savePackagingAction(
  id: string | null,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    await savePackaging(tx, actor, id, {
      name: str(form, "name"),
      lengthMm: cm(form, "length"),
      widthMm: cm(form, "width"),
      heightMm: cm(form, "height"),
      maxWeightGrams: Math.round(num(form, "maxWeight") * 1000),
      emptyWeightGrams: Math.round(num(form, "emptyWeight")),
      active: bool(form, "active"),
      position: Number.isNaN(num(form, "position")) ? 0 : num(form, "position"),
    });
    revalidatePath("/admin/shipping");
    return id ? "Box saved" : "Box added";
  });
}

export async function deletePackagingAction(
  id: string,
  _: ActionState,
  _form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    await deletePackaging(tx, actor, id);
    revalidatePath("/admin/shipping");
    return "Box removed";
  });
}
