"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, runAdmin, str } from "@/admin/action";
import { deleteSizeGuide, saveSizeGuide } from "@/server/catalog/admin";

const ROWS = 12;

export async function saveSizeGuideAction(
  id: string | null,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const columns = str(form, "columns").split(",");
    const rows = Array.from({ length: ROWS }, (_, i) => str(form, `row${i}`).split(","));
    await saveSizeGuide(tx, actor, id, { name: str(form, "name"), columns, rows, notes: str(form, "notes") });
    revalidatePath("/admin/products/size-guides");
    revalidatePath("/", "layout");
    return { ok: true, message: "Size guide saved" };
  });
}

export async function deleteSizeGuideAction(
  id: string,
  _: ActionState,
  _form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    await deleteSizeGuide(tx, actor, id);
    revalidatePath("/admin/products/size-guides");
    return { ok: true, message: "Size guide deleted" };
  });
}
