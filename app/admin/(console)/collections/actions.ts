"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, num, runAdmin, str } from "@/admin/action";
import { saveCollection } from "@/server/catalog/admin";
import { saveImage } from "@/server/media/store";

export async function saveCollectionAction(
  id: string | null,
  _: ActionState,
  form: FormData,
): Promise<ActionState> {
  return runAdmin(async ({ tx, actor }) => {
    let mediaId = str(form, "mediaId") || null;
    const file = form.get("image");
    if (file instanceof File && file.size > 0) mediaId = (await saveImage(tx, file, str(form, "title"))).id;
    if (form.get("removeImage") === "on") mediaId = null;
    const kind = str(form, "kind") === "rule" ? "rule" : "manual";
    const saved = await saveCollection(
      tx,
      actor,
      id,
      {
        title: str(form, "title"),
        slug: str(form, "slug") || undefined,
        description: String(form.get("description") ?? ""),
        kind,
        rule: {
          kinds: form.getAll("ruleKind").map(String),
          tags: str(form, "ruleTags")
            .split(",")
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean),
        },
        status: str(form, "status") === "active" ? "active" : "draft",
        sortOrder: Number.isFinite(num(form, "sortOrder")) ? num(form, "sortOrder") : 0,
        seoTitle: str(form, "seoTitle"),
        seoDescription: str(form, "seoDescription"),
        mediaId,
      },
      kind === "manual" ? form.getAll("product").map(String) : undefined,
    );
    revalidatePath("/admin/collections");
    revalidatePath("/", "layout");
    return id
      ? { ok: true, message: "Collection saved" }
      : { ok: true, message: "Collection created", redirect: `/admin/collections/${saved}` };
  });
}
