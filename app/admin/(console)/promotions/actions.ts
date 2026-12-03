"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, runAdmin, str } from "@/admin/action";
import { CouponError, saveCoupon } from "@/server/promotions/coupons";
import { randsToCents } from "@/server/settings/fields";

const sast = (v: string, end = false) => (v ? new Date(`${v}T${end ? "23:59:59" : "00:00:00"}+02:00`) : null);
const intOrNull = (v: string) => (v === "" ? null : Number(v));

export async function saveCouponAction(
  id: string | null,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    const type = str(form, "type");
    const rawValue = str(form, "value");
    const value = type === "fixed" ? randsToCents(rawValue || "0") : Number(rawValue || 0);
    const min = randsToCents(str(form, "minSubtotal") || "0");
    if (Number.isNaN(value) || Number.isNaN(min)) throw new CouponError("Check the amounts");
    const saved = await saveCoupon(tx, actor, id, {
      code: str(form, "code"),
      description: str(form, "description"),
      type,
      value,
      minSubtotalCents: min,
      startsAt: sast(str(form, "startsAt")),
      endsAt: sast(str(form, "endsAt"), true),
      usageLimit: intOrNull(str(form, "usageLimit")),
      usageLimitPerCustomer: intOrNull(str(form, "usageLimitPerCustomer")),
      productIds: form.getAll("product").map(String),
      collectionIds: form.getAll("collection").map(String),
      active: form.get("active") === "on",
    });
    revalidatePath("/admin/promotions");
    return id
      ? { ok: true, message: "Code saved" }
      : { ok: true, message: "Code created", redirect: `/admin/promotions/${saved}` };
  });
}
