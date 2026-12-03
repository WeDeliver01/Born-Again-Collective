import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { exportProductsCsv, importProductsCsv, parseCsv, toCsv } from "@/server/catalog/csv";
import { CATALOG_TABLES } from "./fixtures";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();

describe("CSV", () => {
  beforeEach(() => resetTables(db, CATALOG_TABLES));

  it("parses quoted fields and escapes formulas on export", () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
    expect(toCsv([["=SUM(A1)", "plain"]])).toBe(`"'=SUM(A1)",plain`);
  });

  it("imports products grouped by slug, then round-trips through export", async () => {
    const csv = [
      "slug,title,kind,status,tags,option1_name,option1_value,sku,price,stock",
      "grace-tee,Grace Tee,standard,active,tees;grace,Size,S,GT-S,350,4",
      "grace-tee,Grace Tee,standard,active,tees;grace,Size,M,GT-M,350,6",
      "grace-tee,Grace Tee,standard,active,tees;grace,Size,XL,GT-XL,380.00,1",
      "bad-one,Bad,standard,draft,,,,BAD,abc,",
    ].join("\n");
    const report = await importProductsCsv(db, actor, csv);
    expect(report).toMatchObject({ created: 1, variants: 3 });
    expect(report.errors[0]).toMatch(/bad-one: .*price/);
    const [p] = await db.select().from(schema.products).where(eq(schema.products.slug, "grace-tee"));
    expect(p!.status).toBe("active");
    const vs = await db
      .select()
      .from(schema.variants)
      .where(eq(schema.variants.productId, p!.id))
      .orderBy(schema.variants.position);
    expect(vs.map((v) => [v.sku, v.priceCents, v.onHand])).toEqual([
      ["GT-S", 35_000, 4],
      ["GT-M", 35_000, 6],
      ["GT-XL", 38_000, 1],
    ]);
    const out = await exportProductsCsv(db);
    expect(out).toContain("grace-tee,Grace Tee,standard,active,,,tees;grace,Size,XL,,,GT-XL,380.00,,1");

    const again = await importProductsCsv(
      db,
      actor,
      csv.split("\n").slice(0, 3).join("\n").replace(",4", ",9"),
    );
    expect(again.updated).toBe(1);
    const [s] = await db.select().from(schema.variants).where(eq(schema.variants.sku, "GT-S"));
    expect(s!.onHand).toBe(9);
  });
});
