import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { newSection } from "@/content/sections";
import { schema } from "@/db/client";
import type { Section } from "@/db/schema/content";
import { DEFAULT_PAGES } from "@/server/content/defaults";
import { ensureDefaultPages } from "@/server/content/pages";
import { rewriteCourierCopy, updateCourierCopy } from "@/server/content/pudo-copy";
import { COMMERCE_TABLES } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();
const T = schema;

/** The shipping policy as stores started with it while The Courier Guy delivered to the door. */
const OLD_SHIPPING = `We deliver across South Africa.

## Options
- **The Courier Guy** to your door. The cost is calculated at checkout from your address and parcel size.
- **Pudo locker** near you, priced by the size of your parcel.
- **Collect** from our studio, free, where offered.

## Times
In-stock items usually leave within 2 working days of payment. Personalised items take longer to make; the time is shown on the product. Courier delivery then takes 1 to 4 working days depending on where you are.

## Tracking
You receive a tracking link by email as soon as your parcel is booked, and you can follow your order from the link in your confirmation email.`;

const OLD_PRIVACY_LINE =
  "Only with the companies needed to complete your order: our payment providers (Yoco, BobPay), our couriers (The Courier Guy, Pudo) and our email provider. We never sell your information.";

const textSection = (body: string): Section => {
  const s = newSection("rich_text");
  return { ...s, settings: { ...s.settings, heading: "Shipping", body } } as Section;
};

const bodyOf = (sections: Section[] | null) =>
  JSON.stringify((sections ?? []).map((s) => (s.settings as { body?: string }).body ?? ""));

describe("pudo copy update", () => {
  beforeEach(() => resetTables(db, COMMERCE_TABLES));

  it("turns the old starter shipping policy into the new one, word for word", () => {
    const next = DEFAULT_PAGES.find((p) => p.slug === "shipping")!.sections()[0]!;
    expect(rewriteCourierCopy(OLD_SHIPPING)).toBe((next.settings as { body: string }).body);
    expect(rewriteCourierCopy(OLD_PRIVACY_LINE)).toContain("our courier (Pudo) and our email provider");
    // Running it again changes nothing.
    expect(rewriteCourierCopy(rewriteCourierCopy(OLD_SHIPPING))).toBe(rewriteCourierCopy(OLD_SHIPPING));
  });

  it("updates live pages with a new version, FAQs and announcements, and reports what it cannot fix", async () => {
    await ensureDefaultPages(db);
    const [shipping] = await db.select().from(T.pages).where(eq(T.pages.slug, "shipping"));
    // The live page as the store had it, with an edit of the store's own.
    const live = [textSection(`${OLD_SHIPPING}\n\nWe use The Courier Guy for large orders.`)];
    await db.update(T.pages).set({ published: live, draft: live }).where(eq(T.pages.id, shipping!.id));
    await db.insert(T.faqs).values({
      question: "Who delivers?",
      answer: "The Courier Guy or Pudo, whichever you choose at checkout.",
    });
    await db
      .insert(T.announcements)
      .values({ text: "Free delivery with The Courier Guy to your door this week" });

    const dry = await updateCourierCopy(db, actor, { dryRun: true });
    expect(dry.changed).toContain('Page "Shipping" (/pages/shipping), live page');
    const [untouched] = await db.select().from(T.pages).where(eq(T.pages.id, shipping!.id));
    expect(bodyOf(untouched!.published)).toContain("**The Courier Guy** to your door");

    const report = await updateCourierCopy(db, actor);
    expect(report.changed).toEqual(
      expect.arrayContaining([
        'Page "Shipping" (/pages/shipping), live page',
        'FAQ "Who delivers?"',
        'Announcement "Free delivery with The Courier Guy to your door this week"',
      ]),
    );
    // The store's own sentence is not guessed at: it is reported.
    expect(report.check).toEqual([
      expect.stringMatching(/Shipping.*We use The Courier Guy for large orders/),
    ]);

    const [after] = await db.select().from(T.pages).where(eq(T.pages.id, shipping!.id));
    const body = bodyOf(after!.published);
    expect(body).toContain("**Pudo to your door**");
    expect(body).toContain("Pudo sends you a collection code");
    expect(body).toContain("Pudo delivery then takes");
    expect(bodyOf(after!.draft)).toBe(body);
    const versions = await db.select().from(T.pageVersions).where(eq(T.pageVersions.pageId, shipping!.id));
    expect(versions.at(-1)!.actorEmail).toBe(actor.email);
    const [faq] = await db.select().from(T.faqs);
    expect(faq!.answer).toBe("Pudo, whichever you choose at checkout.");
    const [announcement] = await db.select().from(T.announcements);
    expect(announcement!.text).toBe("Free delivery with Pudo to your door this week");

    // A second run finds nothing new.
    const again = await updateCourierCopy(db, actor);
    expect(again.changed).toEqual([]);
  });
});
