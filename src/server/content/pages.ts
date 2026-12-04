import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { validateSections } from "@/content/sections";
import { type Db, type DbOrTx, schema } from "@/db/client";
import type { Section } from "@/db/schema/content";
import { type Actor, audit } from "@/server/audit";
import { viaCache } from "@/server/cache";
import { slugify } from "@/server/catalog/slug";
import { UserError } from "@/server/errors";
import { DEFAULT_PAGES, STARTER_ACTOR } from "./defaults";

const T = schema;
const MAX_VERSIONS = 30;
const RESERVED = new Set(["admin", "api", "account", "auth", "cart", "checkout", "orders", "preview"]);

export type Page = typeof schema.pages.$inferSelect;

/** Create any missing starter page. Home starts as a draft; policy pages start published so checkout links work. */
export async function ensureDefaultPages(db: DbOrTx) {
  const existing = await db
    .select({ slug: T.pages.slug })
    .from(T.pages)
    .where(
      inArray(
        T.pages.slug,
        DEFAULT_PAGES.map((p) => p.slug),
      ),
    );
  for (const p of DEFAULT_PAGES) {
    if (existing.some((e) => e.slug === p.slug)) continue;
    const sections = p.sections() as Section[];
    const publish = p.kind === "policy";
    const [row] = await db
      .insert(T.pages)
      .values({
        slug: p.slug,
        title: p.title,
        kind: p.kind,
        seoDescription: p.seoDescription,
        draft: sections,
        published: publish ? sections : null,
        publishedAt: publish ? new Date() : null,
      })
      .onConflictDoNothing()
      .returning({ id: T.pages.id });
    if (row && publish)
      await db
        .insert(T.pageVersions)
        .values({ pageId: row.id, title: p.title, sections, actorEmail: STARTER_ACTOR });
  }
}

let defaultsChecked = false;

/** ensureDefaultPages, at most once per process (the admin Pages list calls it on every visit). */
export async function ensureDefaultPagesOnce(db: Db) {
  if (defaultsChecked) return;
  await db.transaction((tx) => ensureDefaultPages(tx));
  defaultsChecked = true;
}

export async function listPages(db: DbOrTx) {
  const pages = await db.select().from(T.pages).orderBy(asc(T.pages.kind), asc(T.pages.title));
  const latest = pages.length
    ? await db
        .selectDistinctOn([T.pageVersions.pageId], {
          pageId: T.pageVersions.pageId,
          actorEmail: T.pageVersions.actorEmail,
        })
        .from(T.pageVersions)
        .where(
          inArray(
            T.pageVersions.pageId,
            pages.map((p) => p.id),
          ),
        )
        .orderBy(T.pageVersions.pageId, desc(T.pageVersions.createdAt))
    : [];
  return pages.map((p) => ({
    ...p,
    hasDraftChanges: canonical(p.draft) !== canonical(p.published),
    starterWording: latest.find((l) => l.pageId === p.id)?.actorEmail === STARTER_ACTOR,
  }));
}

export async function getPage(db: DbOrTx, id: string) {
  const [p] = await db.select().from(T.pages).where(eq(T.pages.id, id));
  return p ?? null;
}

async function loadPublishedPage(db: DbOrTx, slug: string) {
  const [p] = await db
    .select()
    .from(T.pages)
    .where(and(eq(T.pages.slug, slug), sql`${T.pages.published} is not null`));
  return p ?? null;
}

async function loadPublishedHome(db: DbOrTx) {
  const [p] = await db
    .select()
    .from(T.pages)
    .where(and(eq(T.pages.kind, "home"), sql`${T.pages.published} is not null`))
    .limit(1);
  return p ?? null;
}

export const pageMetaSchema = z.object({
  title: z.string().trim().min(1, "Required").max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Lowercase letters, numbers and dashes only")
    .max(80)
    .refine((s) => !RESERVED.has(s), "That address is used by the store"),
  seoTitle: z.string().trim().max(70).default(""),
  seoDescription: z.string().trim().max(170).default(""),
});

function metaErrors(err: z.ZodError) {
  return Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message]));
}

export async function createPage(
  db: DbOrTx,
  actor: Actor,
  raw: Omit<z.input<typeof pageMetaSchema>, "slug"> & { slug?: string },
) {
  const parsed = pageMetaSchema.safeParse({ ...raw, slug: raw.slug?.trim() || slugify(raw.title ?? "") });
  if (!parsed.success) throw new UserError("Please check the highlighted fields.", metaErrors(parsed.error));
  const [row] = await db
    .insert(T.pages)
    .values({ ...parsed.data, kind: "landing", draft: [] })
    .onConflictDoNothing()
    .returning({ id: T.pages.id });
  if (!row)
    throw new UserError("Please check the highlighted fields.", { slug: "A page already uses this address" });
  await audit(db, actor, { action: "page.create", entityType: "page", entityId: row.id, after: parsed.data });
  return row.id;
}

async function lockPage(db: DbOrTx, id: string) {
  const [p] = await db.select().from(T.pages).where(eq(T.pages.id, id)).for("update");
  if (!p) throw new UserError("That page was not found.");
  return p;
}

export async function savePageMeta(
  db: DbOrTx,
  actor: Actor,
  id: string,
  raw: z.input<typeof pageMetaSchema>,
) {
  const p = await lockPage(db, id);
  const parsed = pageMetaSchema.safeParse(p.kind === "landing" ? raw : { ...raw, slug: p.slug });
  if (!parsed.success) throw new UserError("Please check the highlighted fields.", metaErrors(parsed.error));
  const [clash] = await db
    .select({ id: T.pages.id })
    .from(T.pages)
    .where(and(eq(T.pages.slug, parsed.data.slug), notInArray(T.pages.id, [id])));
  if (clash)
    throw new UserError("Please check the highlighted fields.", { slug: "A page already uses this address" });
  await db
    .update(T.pages)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(T.pages.id, id));
  await audit(db, actor, {
    action: "page.update",
    entityType: "page",
    entityId: id,
    before: { title: p.title, slug: p.slug, seoTitle: p.seoTitle, seoDescription: p.seoDescription },
    after: parsed.data,
  });
}

/** JSON with object keys sorted, so the same content gives the same text after a JSONB round trip. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

/** Identifies a draft's content, so a save can tell whether someone else changed it meanwhile. */
export function draftToken(draft: unknown): string {
  return createHash("sha256")
    .update(canonical(draft ?? []))
    .digest("hex")
    .slice(0, 24);
}

/**
 * Save the draft. `expectedToken` is the token of the draft the editor started from; a different
 * draft on the server means someone else saved, and their work is not overwritten. Returns the new token.
 */
export async function saveDraft(db: DbOrTx, actor: Actor, id: string, raw: unknown, expectedToken?: string) {
  const p = await lockPage(db, id);
  if (expectedToken && draftToken(p.draft) !== expectedToken)
    throw new UserError("Someone else saved this page since you opened it. Reload to see their changes.");
  const v = validateSections(raw);
  if (!v.ok) throw new SectionErrors(v.errors);
  await db
    .update(T.pages)
    .set({ draft: v.sections as Section[], updatedAt: new Date() })
    .where(eq(T.pages.id, id));
  await audit(db, actor, {
    action: "page.draft_saved",
    entityType: "page",
    entityId: id,
    after: { sections: v.sections.map((s) => s.type) },
  });
  return draftToken(v.sections);
}

export class SectionErrors extends UserError {
  constructor(public readonly sectionErrors: Record<string, Record<string, string>>) {
    super("Some sections need attention. They are marked in red.");
  }
}

export async function publishPage(db: DbOrTx, actor: Actor, id: string) {
  const p = await lockPage(db, id);
  const v = validateSections(p.draft);
  if (!v.ok) throw new SectionErrors(v.errors);
  if (p.kind !== "home" && !v.sections.some((s) => !s.hidden))
    throw new UserError("Add at least one visible section before publishing.");
  await db
    .update(T.pages)
    .set({ published: v.sections as Section[], publishedAt: new Date(), updatedAt: new Date() })
    .where(eq(T.pages.id, id));
  await db
    .insert(T.pageVersions)
    .values({ pageId: id, title: p.title, sections: v.sections as Section[], actorEmail: actor.email });
  // Keep the most recent versions only.
  await db.execute(sql`
    delete from page_versions where page_id = ${id} and id not in (
      select id from page_versions where page_id = ${id} order by created_at desc, id desc limit ${MAX_VERSIONS}
    )`);
  await audit(db, actor, {
    action: "page.publish",
    entityType: "page",
    entityId: id,
    before: { sections: (p.published ?? []).map((s) => s.type) },
    after: { sections: v.sections.map((s) => s.type) },
  });
  return p;
}

export async function unpublishPage(db: DbOrTx, actor: Actor, id: string) {
  const p = await lockPage(db, id);
  if (p.kind === "policy")
    throw new UserError("Policy pages are linked from checkout and must stay published.");
  await db
    .update(T.pages)
    .set({ published: null, publishedAt: null, updatedAt: new Date() })
    .where(eq(T.pages.id, id));
  await audit(db, actor, { action: "page.unpublish", entityType: "page", entityId: id });
  return p;
}

/** Put an earlier published version back into the draft. Publish to make it live. */
export async function restoreVersion(db: DbOrTx, actor: Actor, pageId: string, versionId: number) {
  await lockPage(db, pageId);
  const [v] = await db
    .select()
    .from(T.pageVersions)
    .where(and(eq(T.pageVersions.id, versionId), eq(T.pageVersions.pageId, pageId)));
  if (!v) throw new UserError("That version was not found.");
  await db.update(T.pages).set({ draft: v.sections, updatedAt: new Date() }).where(eq(T.pages.id, pageId));
  await audit(db, actor, {
    action: "page.restore_version",
    entityType: "page",
    entityId: pageId,
    after: { versionId, publishedAt: v.createdAt.toISOString() },
  });
}

export async function deletePage(db: DbOrTx, actor: Actor, id: string) {
  const p = await lockPage(db, id);
  if (p.kind !== "landing") throw new UserError("The home page and policy pages cannot be deleted.");
  await db.delete(T.pages).where(eq(T.pages.id, id));
  await audit(db, actor, {
    action: "page.delete",
    entityType: "page",
    entityId: id,
    before: { title: p.title, slug: p.slug },
  });
  return p;
}

export function pageVersions(db: DbOrTx, pageId: string) {
  return db
    .select({
      id: T.pageVersions.id,
      actorEmail: T.pageVersions.actorEmail,
      createdAt: T.pageVersions.createdAt,
      title: T.pageVersions.title,
    })
    .from(T.pageVersions)
    .where(eq(T.pageVersions.pageId, pageId))
    .orderBy(desc(T.pageVersions.createdAt), desc(T.pageVersions.id));
}

export const draftDiffers = (p: { draft: unknown; published: unknown }) =>
  canonical(p.draft) !== canonical(p.published);

export const pagePath = (p: { kind: string; slug: string }) => (p.kind === "home" ? "/" : `/pages/${p.slug}`);

export function publishedPageBySlug(db: DbOrTx, slug: string) {
  return viaCache(db, `pages:slug:${slug}`, ["pages"], 60_000, () => loadPublishedPage(db, slug));
}

export function publishedHome(db: DbOrTx) {
  return viaCache(db, "pages:home", ["pages"], 60_000, () => loadPublishedHome(db));
}
