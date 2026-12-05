import "server-only";
import { asc, eq } from "drizzle-orm";
import { validateSections } from "@/content/sections";
import { type DbOrTx, schema } from "@/db/client";
import type { Section } from "@/db/schema/content";
import { type Actor, audit } from "@/server/audit";

const T = schema;

/**
 * Store copy written while The Courier Guy delivered to the door, rewritten for Pudo as the only
 * courier. Each rule leaves its own result alone, so running it again changes nothing.
 */
const RULES: [RegExp, string][] = [
  [/\*\*The Courier Guy\*\* to your door/g, "**Pudo to your door**"],
  [/The Courier Guy to your door/g, "Pudo to your door"],
  [/The Courier Guy, door to door/g, "Pudo to your door"],
  [/our couriers \(The Courier Guy, Pudo\)/g, "our courier (Pudo)"],
  [/\((?:The Courier Guy, Pudo|Pudo, The Courier Guy)\)/g, "(Pudo)"],
  [/The Courier Guy (?:and|or) Pudo|Pudo (?:and|or) The Courier Guy/g, "Pudo"],
  [/Courier delivery then takes/g, "Pudo delivery then takes"],
  [
    /^We deliver across South Africa\.$/gm,
    "We deliver across South Africa with Pudo, to your door or to a Pudo locker near you.",
  ],
  [
    /- \*\*Pudo locker\*\* near you, priced by the size of your parcel\./g,
    "- **Pudo locker** near you. Choose it at checkout; the price depends on the size of your parcel. Pudo sends you a collection code when your parcel is in the locker.",
  ],
];

/** Mentions no rule can rewrite safely: left for the store owner. */
const LEFTOVER = /courier guy|shiplogic/i;

export function rewriteCourierCopy(text: string): string {
  return RULES.reduce((t, [re, to]) => t.replace(re, to), text);
}

/** Every string in a value (page sections), rewritten. */
function rewriteDeep<V>(value: V): V {
  if (typeof value === "string") return rewriteCourierCopy(value) as V;
  if (Array.isArray(value)) return value.map(rewriteDeep) as V;
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewriteDeep(v)])) as V;
  return value;
}

function leftovers(value: unknown, where: string, out: string[]) {
  const s = JSON.stringify(value ?? "");
  const re = new RegExp(LEFTOVER.source, "gi");
  for (const m of s.matchAll(re)) {
    const i = m.index ?? 0;
    out.push(`${where}: "...${s.slice(Math.max(0, i - 50), i + 60).replace(/\\n/g, " ")}..."`);
  }
}

export interface CopyReport {
  changed: string[];
  check: string[];
}

/**
 * Rewrite Courier Guy wording in pages (live and draft), FAQs, announcements and customer
 * message templates. A live page gets a new version, so the change can be undone from Pages.
 */
export async function updateCourierCopy(
  db: DbOrTx,
  actor: Actor,
  opts: { dryRun?: boolean } = {},
): Promise<CopyReport> {
  const report: CopyReport = { changed: [], check: [] };
  const write = !opts.dryRun;

  for (const p of await db.select().from(T.pages).orderBy(asc(T.pages.slug))) {
    const where = `Page "${p.title}" (/${p.kind === "home" ? "" : `pages/${p.slug}`})`;
    const published = p.published ? rewriteDeep(p.published) : null;
    const draft = rewriteDeep(p.draft);
    const liveChanged = published !== null && JSON.stringify(published) !== JSON.stringify(p.published);
    const draftChanged = JSON.stringify(draft) !== JSON.stringify(p.draft);
    if (liveChanged && !validateSections(published).ok) {
      report.check.push(`${where}: not changed, the page does not pass its own checks. Edit it by hand.`);
      continue;
    }
    if (liveChanged) report.changed.push(`${where}, live page`);
    if (draftChanged && (!liveChanged || JSON.stringify(draft) !== JSON.stringify(published)))
      report.changed.push(`${where}, draft`);
    leftovers(published, `${where}, live page`, report.check);
    if (!write || (!liveChanged && !draftChanged)) continue;
    await db
      .update(T.pages)
      .set({
        draft: draft as Section[],
        ...(liveChanged ? { published: published as Section[], publishedAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(T.pages.id, p.id));
    if (liveChanged)
      await db
        .insert(T.pageVersions)
        .values({ pageId: p.id, title: p.title, sections: published as Section[], actorEmail: actor.email });
    await audit(db, actor, {
      action: liveChanged ? "page.publish" : "page.draft_saved",
      entityType: "page",
      entityId: p.id,
      after: { reason: "Pudo is the only courier" },
    });
  }

  for (const f of await db.select().from(T.faqs)) {
    const question = rewriteCourierCopy(f.question);
    const answer = rewriteCourierCopy(f.answer);
    const where = `FAQ "${f.question.slice(0, 60)}"`;
    if (question !== f.question || answer !== f.answer) {
      report.changed.push(where);
      if (write) {
        await db.update(T.faqs).set({ question, answer, updatedAt: new Date() }).where(eq(T.faqs.id, f.id));
        await audit(db, actor, {
          action: "faq.update",
          entityType: "faq",
          entityId: f.id,
          before: { question: f.question, answer: f.answer },
          after: { question, answer },
        });
      }
    }
    leftovers([question, answer], where, report.check);
  }

  for (const a of await db.select().from(T.announcements)) {
    const text = rewriteCourierCopy(a.text);
    const where = `Announcement "${a.text.slice(0, 60)}"`;
    if (text !== a.text) {
      report.changed.push(where);
      if (write) {
        await db
          .update(T.announcements)
          .set({ text, updatedAt: new Date() })
          .where(eq(T.announcements.id, a.id));
        await audit(db, actor, {
          action: "announcement.update",
          entityType: "announcement",
          entityId: a.id,
          before: { text: a.text },
          after: { text },
        });
      }
    }
    leftovers(text, where, report.check);
  }

  for (const n of await db.select().from(T.notificationTemplates)) {
    const subject = rewriteCourierCopy(n.subject);
    const body = rewriteCourierCopy(n.body);
    const where = `Message template "${n.key}"`;
    if (subject !== n.subject || body !== n.body) {
      report.changed.push(where);
      if (write) {
        await db
          .update(T.notificationTemplates)
          .set({ subject, body, updatedAt: new Date() })
          .where(eq(T.notificationTemplates.key, n.key));
        await audit(db, actor, {
          action: "notification_template.update",
          entityType: "notification_template",
          entityId: n.key,
          before: { subject: n.subject, body: n.body },
          after: { subject, body },
        });
      }
    }
    leftovers([subject, body], where, report.check);
  }
  return report;
}
