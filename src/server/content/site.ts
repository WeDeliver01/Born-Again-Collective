import "server-only";
import { and, asc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { type DbOrTx, schema } from "@/db/client";
import { MENU_KEYS, type MenuItem, type MenuKey } from "@/db/schema/content";
import { type Actor, audit } from "@/server/audit";
import { viaCache } from "@/server/cache";
import { UserError } from "@/server/errors";

const T = schema;

const fieldErrors = (err: z.ZodError) =>
  Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message]));
const link = z
  .string()
  .trim()
  .max(500)
  .refine((v) => /^(\/(?!\/)|https:\/\/|mailto:|tel:)/.test(v), "Start with /, https://, mailto: or tel:");

// Menus ---------------------------------------------------------------------------------------

export const MENU_LABELS: Record<MenuKey, { title: string; help: string }> = {
  header: { title: "Header", help: "The main links across the top. Four or five read best." },
  footer_shop: { title: "Footer: Shop", help: "Shopping links in the footer." },
  footer_help: {
    title: "Footer: Help",
    help: "Help and policy links in the footer. Your email and phone are added below them.",
  },
};

const menuSchema = z
  .array(z.object({ label: z.string().trim().min(1, "Required").max(40), href: link }))
  .max(12);

/** Loader behind getMenus. */
async function loadMenus(db: DbOrTx): Promise<Partial<Record<MenuKey, MenuItem[]>>> {
  const rows = await db.select().from(T.navigationMenus);
  return Object.fromEntries(rows.map((r) => [r.key, r.items]));
}

export async function saveMenu(db: DbOrTx, actor: Actor, key: MenuKey, raw: unknown) {
  if (!MENU_KEYS.includes(key)) throw new UserError("Unknown menu.");
  const parsed = menuSchema.safeParse(raw);
  if (!parsed.success) throw new UserError("Please check the highlighted links.", fieldErrors(parsed.error));
  const [before] = await db.select().from(T.navigationMenus).where(eq(T.navigationMenus.key, key));
  await db
    .insert(T.navigationMenus)
    .values({ key, items: parsed.data, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: T.navigationMenus.key,
      set: { items: parsed.data, updatedAt: new Date() },
    });
  await audit(db, actor, {
    action: "menu.update",
    entityType: "menu",
    entityId: key,
    before: before?.items ?? null,
    after: parsed.data,
  });
}

export async function resetMenu(db: DbOrTx, actor: Actor, key: MenuKey) {
  const [before] = await db.delete(T.navigationMenus).where(eq(T.navigationMenus.key, key)).returning();
  if (before)
    await audit(db, actor, { action: "menu.reset", entityType: "menu", entityId: key, before: before.items });
}

// Announcements -------------------------------------------------------------------------------

const optionalDate = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (!v) return null;
    // Entered in the store's time zone (South Africa has no daylight saving).
    const d = new Date(`${v.length === 16 ? `${v}:00` : v}+02:00`);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: "custom", message: "Enter a valid date and time" });
      return z.NEVER;
    }
    return d;
  });

export const announcementSchema = z
  .object({
    text: z.string().trim().min(1, "Required").max(160),
    linkLabel: z.string().trim().max(40).default(""),
    linkUrl: z.union([link, z.literal("")]).default(""),
    active: z.boolean(),
    dismissible: z.boolean(),
    startsAt: optionalDate,
    endsAt: optionalDate,
  })
  .superRefine((v, ctx) => {
    if (v.startsAt && v.endsAt && v.endsAt <= v.startsAt)
      ctx.addIssue({ code: "custom", path: ["endsAt"], message: "End after the start" });
    if (v.linkLabel && !v.linkUrl)
      ctx.addIssue({ code: "custom", path: ["linkUrl"], message: "Add the link" });
  });

export function listAnnouncements(db: DbOrTx) {
  return db
    .select()
    .from(T.announcements)
    .orderBy(asc(T.announcements.position), asc(T.announcements.createdAt));
}

/** The announcement to show now: the first active one whose schedule includes this moment. */
export async function currentAnnouncement(db: DbOrTx, now = new Date()) {
  const [a] = await db
    .select()
    .from(T.announcements)
    .where(
      and(
        eq(T.announcements.active, true),
        or(isNull(T.announcements.startsAt), lte(T.announcements.startsAt, now)),
        or(isNull(T.announcements.endsAt), gt(T.announcements.endsAt, now)),
      ),
    )
    .orderBy(asc(T.announcements.position), asc(T.announcements.createdAt))
    .limit(1);
  return a ?? null;
}

export async function saveAnnouncement(
  db: DbOrTx,
  actor: Actor,
  id: string | null,
  raw: z.input<typeof announcementSchema>,
) {
  const parsed = announcementSchema.safeParse(raw);
  if (!parsed.success) throw new UserError("Please check the highlighted fields.", fieldErrors(parsed.error));
  const v = { ...parsed.data, updatedAt: new Date() };
  if (id) {
    const [before] = await db.select().from(T.announcements).where(eq(T.announcements.id, id));
    if (!before) throw new UserError("That announcement was not found.");
    await db.update(T.announcements).set(v).where(eq(T.announcements.id, id));
    await audit(db, actor, {
      action: "announcement.update",
      entityType: "announcement",
      entityId: id,
      before,
      after: parsed.data,
    });
    return id;
  }
  const [{ next }] = (await db
    .select({ next: sql<number>`coalesce(max(${T.announcements.position}), -1) + 1` })
    .from(T.announcements)) as [{ next: number }];
  const [row] = await db
    .insert(T.announcements)
    .values({ ...v, position: next })
    .returning({ id: T.announcements.id });
  await audit(db, actor, {
    action: "announcement.create",
    entityType: "announcement",
    entityId: row!.id,
    after: parsed.data,
  });
  return row!.id;
}

export async function deleteAnnouncement(db: DbOrTx, actor: Actor, id: string) {
  const [before] = await db.delete(T.announcements).where(eq(T.announcements.id, id)).returning();
  if (!before) throw new UserError("That announcement was not found.");
  await audit(db, actor, { action: "announcement.delete", entityType: "announcement", entityId: id, before });
}

/** Move a row one place up or down by swapping positions with its neighbour. */
async function move(
  db: DbOrTx,
  table: typeof T.announcements | typeof T.faqs,
  id: string,
  dir: -1 | 1,
  scope?: { group: string },
) {
  const rows = await db
    .select({ id: table.id, position: table.position })
    .from(table)
    .where(scope && "group" in table ? eq((table as typeof T.faqs).group, scope.group) : undefined)
    .orderBy(asc(table.position), asc(table.createdAt));
  const i = rows.findIndex((r) => r.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return;
  // Renumber so equal positions cannot block a swap.
  const order = rows.map((r) => r.id);
  [order[i], order[j]] = [order[j]!, order[i]!];
  for (const [pos, rid] of order.entries())
    await db.update(table).set({ position: pos }).where(eq(table.id, rid));
}

export async function moveAnnouncement(db: DbOrTx, actor: Actor, id: string, dir: -1 | 1) {
  await move(db, T.announcements, id, dir);
  await audit(db, actor, {
    action: "announcement.move",
    entityType: "announcement",
    entityId: id,
    after: { dir },
  });
}

// FAQs ----------------------------------------------------------------------------------------

export const faqSchema = z.object({
  group: z.string().trim().min(1, "Required").max(60),
  question: z.string().trim().min(3, "Required").max(200),
  answer: z.string().trim().min(1, "Required").max(4_000),
  published: z.boolean(),
});

export function listFaqs(db: DbOrTx, opts: { publishedOnly?: boolean; group?: string } = {}) {
  return viaCache(db, `faqs:${JSON.stringify(opts)}`, ["faqs"], 60_000, () => loadFaqs(db, opts));
}

async function loadFaqs(db: DbOrTx, opts: { publishedOnly?: boolean; group?: string }) {
  const conds = [];
  if (opts.publishedOnly) conds.push(eq(T.faqs.published, true));
  if (opts.group) conds.push(eq(T.faqs.group, opts.group));
  return db
    .select()
    .from(T.faqs)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(T.faqs.group), asc(T.faqs.position), asc(T.faqs.createdAt));
}

/** FAQs in groups, groups in the order their first question was added. */
export function groupFaqs<F extends { group: string; createdAt: Date }>(faqs: F[]) {
  const groups = new Map<string, F[]>();
  for (const f of [...faqs]) groups.set(f.group, [...(groups.get(f.group) ?? []), f]);
  return [...groups.entries()]
    .map(([group, items]) => ({ group, items, first: Math.min(...items.map((i) => i.createdAt.getTime())) }))
    .sort((a, b) => a.first - b.first);
}

export async function saveFaq(db: DbOrTx, actor: Actor, id: string | null, raw: z.input<typeof faqSchema>) {
  const parsed = faqSchema.safeParse(raw);
  if (!parsed.success) throw new UserError("Please check the highlighted fields.", fieldErrors(parsed.error));
  if (id) {
    const [before] = await db.select().from(T.faqs).where(eq(T.faqs.id, id));
    if (!before) throw new UserError("That question was not found.");
    await db
      .update(T.faqs)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(T.faqs.id, id));
    await audit(db, actor, {
      action: "faq.update",
      entityType: "faq",
      entityId: id,
      before,
      after: parsed.data,
    });
    return id;
  }
  const [{ next }] = (await db
    .select({ next: sql<number>`coalesce(max(${T.faqs.position}), -1) + 1` })
    .from(T.faqs)
    .where(eq(T.faqs.group, parsed.data.group))) as [{ next: number }];
  const [row] = await db
    .insert(T.faqs)
    .values({ ...parsed.data, position: next })
    .returning({ id: T.faqs.id });
  await audit(db, actor, { action: "faq.create", entityType: "faq", entityId: row!.id, after: parsed.data });
  return row!.id;
}

export async function deleteFaq(db: DbOrTx, actor: Actor, id: string) {
  const [before] = await db.delete(T.faqs).where(eq(T.faqs.id, id)).returning();
  if (!before) throw new UserError("That question was not found.");
  await audit(db, actor, { action: "faq.delete", entityType: "faq", entityId: id, before });
}

export async function moveFaq(db: DbOrTx, actor: Actor, id: string, dir: -1 | 1) {
  const [f] = await db.select().from(T.faqs).where(eq(T.faqs.id, id));
  if (!f) throw new UserError("That question was not found.");
  await move(db, T.faqs, id, dir, { group: f.group });
  await audit(db, actor, { action: "faq.move", entityType: "faq", entityId: id, after: { dir } });
}

/** Saved menus. A key with no row means "use the store's built-in links". */
export function getMenus(db: DbOrTx): Promise<Partial<Record<MenuKey, MenuItem[]>>> {
  return viaCache(db, "menus", ["navigation_menus"], 60_000, () => loadMenus(db));
}
