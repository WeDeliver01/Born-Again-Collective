import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { newSection, validateSections } from "@/content/sections";
import { schema } from "@/db/client";
import { POLICY_SLUGS } from "@/server/content/defaults";
import {
  createPage,
  deletePage,
  draftToken,
  ensureDefaultPages,
  listPages,
  pageVersions,
  publishedHome,
  publishPage,
  restoreVersion,
  saveDraft,
  unpublishPage,
} from "@/server/content/pages";
import {
  currentAnnouncement,
  groupFaqs,
  listFaqs,
  saveAnnouncement,
  saveFaq,
  saveMenu,
} from "@/server/content/site";
import { getSetting, updateSetting } from "@/server/settings/service";
import { contrastRatio } from "@/ui/contrast";
import { RichText } from "@/ui/rich-text";
import { COMMERCE_TABLES } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;

beforeEach(async () => {
  await resetTables(db, COMMERCE_TABLES);
});

describe("sections", () => {
  it("fills defaults, rejects unknown types and unsafe links", () => {
    const hero = newSection("hero");
    const ok = validateSections([{ ...hero, settings: { heading: "Hello" } }]);
    expect(ok.ok && ok.sections[0]!.settings).toMatchObject({
      heading: "Hello",
      primaryHref: "/shop",
      align: "center",
    });

    const bad = validateSections([
      { id: "a", type: "marquee", settings: {} },
      { ...hero, settings: { primaryHref: "javascript:alert(1)" } },
    ]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.a).toEqual({ type: "Unknown section" });
      expect(bad.errors[hero.id]!.primaryHref).toMatch(/Start with/);
    }
  });

  it("renders rich text without unsafe links or raw HTML", () => {
    const html = renderToStaticMarkup(
      createElement(RichText, {
        text: "## Returns\n\nSee [policy](/pages/returns) or [bad](javascript:alert(1)).\n\n<script>x</script>\n\n- one\n- **two**",
      }),
    );
    expect(html).toContain('href="/pages/returns"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<strong>two</strong>");
    expect(html).toContain("<h2");
    // A heading directly followed by text on the next line stays a heading.
    const tight = renderToStaticMarkup(
      createElement(RichText, { text: "## Refunds\nCards take 5 days.\n- one\n- two" }),
    );
    expect(tight).toMatch(/<h2[^>]*>Refunds<\/h2><p>Cards take 5 days.<\/p><ul/);
  });
});

describe("pages", () => {
  it("creates starter pages once; policies are live, home is a draft", async () => {
    await ensureDefaultPages(db);
    await ensureDefaultPages(db);
    const pages = await listPages(db);
    expect(
      pages
        .filter((p) => p.kind === "policy")
        .map((p) => p.slug)
        .sort(),
    ).toEqual([...POLICY_SLUGS].sort());
    expect(pages.every((p) => p.kind !== "policy" || (p.published && p.starterWording))).toBe(true);
    expect(await publishedHome(db)).toBeNull();
    const terms = pages.find((p) => p.slug === "terms")!;
    await expect(unpublishPage(db, actor, terms.id)).rejects.toThrow(/must stay published/);
    await expect(deletePage(db, actor, terms.id)).rejects.toThrow(/cannot be deleted/);
  });

  it("saves drafts, publishes versions, restores, and refuses a stale save", async () => {
    const id = await createPage(db, actor, { title: "Our Story" });
    const [p] = await db.select().from(T.pages).where(eq(T.pages.id, id));
    expect(p!.slug).toBe("our-story");
    await expect(publishPage(db, actor, id)).rejects.toThrow(/at least one visible section/);

    const v1 = [{ ...newSection("rich_text"), settings: { heading: "First", body: "One", width: "narrow" } }];
    const at1 = await saveDraft(db, actor, id, v1, draftToken(p!.draft));
    await publishPage(db, actor, id);
    const v2 = [{ ...v1[0]!, settings: { ...v1[0]!.settings, heading: "Second" } }];
    const at2 = await saveDraft(db, actor, id, v2, at1);
    await publishPage(db, actor, id);
    await expect(saveDraft(db, actor, id, v1, at1)).rejects.toThrow(/Someone else saved/);

    const versions = await pageVersions(db, id);
    expect(versions).toHaveLength(2);
    await restoreVersion(db, actor, id, versions[1]!.id);
    const [restored] = await db.select().from(T.pages).where(eq(T.pages.id, id));
    expect(restored!.draft[0]!.settings.heading).toBe("First");
    expect(restored!.published![0]!.settings.heading).toBe("Second");
    expect(at2).not.toBe(at1);

    await expect(createPage(db, actor, { title: "Again", slug: "our-story" })).rejects.toMatchObject({
      fieldErrors: { slug: expect.any(String) },
    });
    await expect(createPage(db, actor, { title: "Checkout", slug: "checkout" })).rejects.toMatchObject({
      fieldErrors: { slug: expect.stringMatching(/used by the store/) },
    });
  });
});

describe("theme and site content", () => {
  it("refuses unreadable colours", async () => {
    expect(contrastRatio("#8c6d32", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    const base = await getSetting(db, "design.theme");
    await expect(
      updateSetting(db, actor, "design.theme", { ...base, goldDeep: "#d4c19a" }),
    ).rejects.toMatchObject({
      issues: [expect.objectContaining({ path: "goldDeep" })],
    });
    await updateSetting(db, actor, "design.theme", { ...base, gold: "#C9A96E", corners: "sharp" });
    expect((await getSetting(db, "design.theme")).gold).toBe("#c9a96e");
  });

  it("shows the first active announcement inside its dates", async () => {
    const now = new Date("2026-12-10T10:00:00+02:00");
    await saveAnnouncement(db, actor, null, {
      text: "Ended",
      active: true,
      dismissible: true,
      startsAt: "",
      endsAt: "2026-12-01T00:00",
    });
    await saveAnnouncement(db, actor, null, {
      text: "Off",
      active: false,
      dismissible: true,
      startsAt: "",
      endsAt: "",
    });
    await saveAnnouncement(db, actor, null, {
      text: "Christmas",
      active: true,
      dismissible: false,
      startsAt: "2026-12-01T00:00",
      endsAt: "2026-12-26T00:00",
    });
    expect((await currentAnnouncement(db, now))?.text).toBe("Christmas");
    await expect(
      saveAnnouncement(db, actor, null, {
        text: "x",
        active: true,
        dismissible: true,
        startsAt: "2026-12-02T00:00",
        endsAt: "2026-12-01T00:00",
      }),
    ).rejects.toMatchObject({ fieldErrors: { endsAt: expect.any(String) } });
  });

  it("validates menu links and groups FAQs", async () => {
    await expect(
      saveMenu(db, actor, "header", [{ label: "Bad", href: "javascript:alert(1)" }]),
    ).rejects.toThrow();
    await saveMenu(db, actor, "header", [{ label: "Tees", href: "/collections/tees" }]);
    await saveFaq(db, actor, null, {
      group: "Delivery",
      question: "How long?",
      answer: "2 to 4 days.",
      published: true,
    });
    await saveFaq(db, actor, null, {
      group: "Sizing",
      question: "Do they run small?",
      answer: "True to size.",
      published: true,
    });
    await saveFaq(db, actor, null, {
      group: "Delivery",
      question: "Hidden one",
      answer: "x",
      published: false,
    });
    const groups = groupFaqs(await listFaqs(db, { publishedOnly: true }));
    expect(groups.map((g) => [g.group, g.items.length])).toEqual([
      ["Delivery", 1],
      ["Sizing", 1],
    ]);
  });
});
