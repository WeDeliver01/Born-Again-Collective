import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureDefaultPages } from "@/server/content/pages";
import { indexingAllowed } from "@/server/seo/indexing";
import { sitemapEntries } from "@/server/seo/sitemap";
import { COMMERCE_TABLES, makeTee } from "./fixtures";
import { resetTables, testDb } from "./helpers";

const db = testDb();

beforeEach(async () => {
  await resetTables(db, COMMERCE_TABLES);
});

afterEach(() => {
  delete process.env.SITE_INDEXING;
});

describe("search engines", () => {
  it("indexing is on unless SITE_INDEXING is off", () => {
    expect(indexingAllowed()).toBe(true);
    process.env.SITE_INDEXING = "off";
    expect(indexingAllowed()).toBe(false);
    process.env.SITE_INDEXING = "on";
    expect(indexingAllowed()).toBe(true);
  });

  it("the sitemap lists live products and published pages only", async () => {
    await makeTee(db, { title: "Live Tee" });
    await makeTee(db, { title: "Hidden Tee", kind: "addon" });
    await ensureDefaultPages(db);
    const paths = (await sitemapEntries(db)).map((e) => e.path);
    expect(paths).toContain("/");
    expect(paths).toContain("/shop");
    expect(paths.some((p) => p.startsWith("/products/live-tee"))).toBe(true);
    expect(paths.some((p) => p.includes("hidden-tee"))).toBe(false);
    expect(paths).toContain("/pages/terms");
    // The home page starts as a draft and is served at "/", never under /pages.
    expect(paths.filter((p) => p.startsWith("/pages/home"))).toEqual([]);
  });
});
