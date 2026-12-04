"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, bool, runAdmin, str } from "@/admin/action";
import type { PageSection } from "@/content/sections";
import { getDb } from "@/db/client";
import { MENU_KEYS, type MenuKey } from "@/db/schema/content";
import { actorFor, requireAdmin } from "@/server/auth/admin";
import { invalidateAll } from "@/server/cache";
import {
  createPage,
  deletePage,
  pagePath,
  publishPage,
  restoreVersion,
  SectionErrors,
  saveDraft,
  savePageMeta,
  unpublishPage,
} from "@/server/content/pages";
import {
  deleteAnnouncement,
  deleteFaq,
  moveAnnouncement,
  moveFaq,
  resetMenu,
  saveAnnouncement,
  saveFaq,
  saveMenu,
} from "@/server/content/site";
import { isUserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { MediaError, saveImage } from "@/server/media/store";
import { getSetting, updateSetting } from "@/server/settings/service";
import { mediaSrc } from "@/ui/media";

/** Everything on the storefront can change with design edits. */
function refreshStore() {
  revalidatePath("/", "layout");
}

// Pages ---------------------------------------------------------------------------------------

export async function createPageAction(_: ActionState, form: FormData) {
  return runAdmin(async ({ tx, actor }) => {
    const id = await createPage(tx, actor, { title: str(form, "title"), slug: str(form, "slug") });
    return { ok: true, message: "Page created.", redirect: `/admin/design/pages/${id}` };
  });
}

export async function savePageMetaAction(id: string, _: ActionState, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await savePageMeta(tx, actor, id, {
      title: str(form, "title"),
      slug: str(form, "slug"),
      seoTitle: str(form, "seoTitle"),
      seoDescription: str(form, "seoDescription"),
    });
    return "Saved.";
  });
  refreshStore();
  return r;
}

export interface BuilderResult {
  ok: boolean;
  message: string;
  token?: string;
  sectionErrors?: Record<string, Record<string, string>>;
}

/** Save the draft and, when asked, publish it. Called from the builder, not a form. */
export async function saveDraftAction(
  id: string,
  sections: PageSection[],
  expectedToken: string,
  publish: boolean,
): Promise<BuilderResult> {
  const admin = await requireAdmin();
  const actor = await actorFor(admin);
  try {
    const result = await getDb().transaction(async (tx) => {
      const token = await saveDraft(tx, actor, id, sections, expectedToken);
      if (!publish) return { token, path: null };
      const p = await publishPage(tx, actor, id);
      return { token, path: pagePath(p) };
    });
    invalidateAll();
    if (publish) refreshStore();
    revalidatePath(`/admin/design/pages/${id}`);
    return {
      ok: true,
      message: publish ? "Published. Customers see this version now." : "Draft saved.",
      token: result.token,
    };
  } catch (err) {
    if (err instanceof SectionErrors)
      return { ok: false, message: err.message, sectionErrors: err.sectionErrors };
    if (isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "page save failed");
    return { ok: false, message: "Something went wrong. The error has been logged." };
  }
}

export async function unpublishPageAction(id: string, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await unpublishPage(tx, actor, id);
    return "Taken offline. The draft is kept.";
  });
  refreshStore();
  return r;
}

export async function restoreVersionAction(id: string, versionId: number, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await restoreVersion(tx, actor, id, versionId);
    return {
      ok: true,
      message: "Loaded into the draft. Publish to make it live.",
      redirect: `/admin/design/pages/${id}?restored=${versionId}`,
    };
  });
  revalidatePath(`/admin/design/pages/${id}`);
  return r;
}

export async function deletePageAction(id: string, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await deletePage(tx, actor, id);
    return { ok: true, message: "Deleted.", redirect: "/admin/design" };
  });
  refreshStore();
  return r;
}

/** Upload one image for a section. Returns its id and a thumbnail address. */
export async function uploadSectionImageAction(
  form: FormData,
): Promise<{ ok: true; id: string; src: string } | { ok: false; message: string }> {
  await requireAdmin();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose an image." };
  if (file.size > 15 * 1024 * 1024) return { ok: false, message: "Images must be 15 MB or smaller." };
  try {
    const m = await getDb().transaction((tx) => saveImage(tx, file, str(form, "alt")));
    invalidateAll();
    return { ok: true, id: m.id, src: mediaSrc(m, 320) };
  } catch (err) {
    if (err instanceof MediaError || isUserError(err)) return { ok: false, message: err.message };
    logger.error({ err }, "section image upload failed");
    return { ok: false, message: "The image could not be saved." };
  }
}

// Theme and brand -----------------------------------------------------------------------------

export async function saveBrandAction(_: ActionState, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    const current = await getSetting(tx, "design.brand");
    let { logoMediaId, faviconMediaId } = current;
    const logo = form.get("logo");
    if (logo instanceof File && logo.size) logoMediaId = (await saveImage(tx, logo, "Logo")).id;
    if (bool(form, "removeLogo")) logoMediaId = "";
    const icon = form.get("favicon");
    if (icon instanceof File && icon.size) faviconMediaId = (await saveImage(tx, icon, "Icon")).id;
    if (bool(form, "removeFavicon")) faviconMediaId = "";
    const height = Number(str(form, "logoHeight"));
    await updateSetting(tx, actor, "design.brand", {
      logoMediaId,
      faviconMediaId,
      logoHeight: Number.isFinite(height) && height ? Math.round(height) : current.logoHeight,
    });
    return "Saved.";
  });
  refreshStore();
  return r;
}

// Menus ---------------------------------------------------------------------------------------

export async function saveMenuAction(key: MenuKey, _: ActionState, form: FormData) {
  if (!MENU_KEYS.includes(key)) return { ok: false, message: "Unknown menu." };
  const labels = form.getAll("label").map(String);
  const hrefs = form.getAll("href").map(String);
  const items = labels
    .map((label, i) => ({ label: label.trim(), href: (hrefs[i] ?? "").trim() }))
    .filter((x) => x.label || x.href);
  const r = await runAdmin(async ({ tx, actor }) => {
    await saveMenu(tx, actor, key, items);
    return "Menu saved.";
  });
  refreshStore();
  return r;
}

export async function resetMenuAction(key: MenuKey, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await resetMenu(tx, actor, key);
    return { ok: true, message: "Back to the built-in links.", redirect: "/admin/design/menus" };
  });
  refreshStore();
  return r;
}

// Announcements -------------------------------------------------------------------------------

const announcementInput = (form: FormData) => ({
  text: str(form, "text"),
  linkLabel: str(form, "linkLabel"),
  linkUrl: str(form, "linkUrl"),
  active: bool(form, "active"),
  dismissible: bool(form, "dismissible"),
  startsAt: str(form, "startsAt"),
  endsAt: str(form, "endsAt"),
});

export async function saveAnnouncementAction(id: string | null, _: ActionState, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await saveAnnouncement(tx, actor, id, announcementInput(form));
    return id ? "Saved." : { ok: true, message: "Added.", redirect: "/admin/design/announcements" };
  });
  refreshStore();
  return r;
}

export async function deleteAnnouncementAction(id: string, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await deleteAnnouncement(tx, actor, id);
    return "Deleted.";
  });
  refreshStore();
  revalidatePath("/admin/design/announcements");
  return r;
}

export async function moveAnnouncementAction(id: string, dir: -1 | 1, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await moveAnnouncement(tx, actor, id, dir);
    return "Moved.";
  });
  refreshStore();
  revalidatePath("/admin/design/announcements");
  return r;
}

// FAQs ----------------------------------------------------------------------------------------

export async function saveFaqAction(id: string | null, _: ActionState, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await saveFaq(tx, actor, id, {
      group: str(form, "group"),
      question: str(form, "question"),
      answer: String(form.get("answer") ?? ""),
      published: bool(form, "published"),
    });
    return id ? "Saved." : { ok: true, message: "Added.", redirect: "/admin/design/faqs" };
  });
  refreshStore();
  revalidatePath("/admin/design/faqs");
  return r;
}

export async function deleteFaqAction(id: string, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await deleteFaq(tx, actor, id);
    return "Deleted.";
  });
  refreshStore();
  revalidatePath("/admin/design/faqs");
  return r;
}

export async function moveFaqAction(id: string, dir: -1 | 1, _: ActionState) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await moveFaq(tx, actor, id, dir);
    return "Moved.";
  });
  refreshStore();
  revalidatePath("/admin/design/faqs");
  return r;
}
