"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, num, runAdmin, str } from "@/admin/action";
import { adjustStock, CatalogError } from "@/server/catalog/admin";

const REASONS = ["received", "adjusted", "correction"] as const;

export async function adjustStockAction(
  variantId: string,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const mode = str(form, "mode") === "set" ? "set" : "add";
    const quantity = num(form, "quantity");
    const reason = REASONS.find((r) => r === str(form, "reason")) ?? "adjusted";
    if (!Number.isInteger(quantity))
      throw new CatalogError("Enter a whole number", { quantity: "Whole number" });
    const after = await adjustStock(tx, actor, {
      variantId,
      mode,
      quantity,
      reason,
      note: str(form, "note"),
    });
    revalidatePath("/admin/inventory");
    revalidatePath("/", "layout");
    return { ok: true, message: `Now ${after} on hand` };
  });
}
