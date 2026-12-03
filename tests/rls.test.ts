import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { testDb } from "./helpers";

const db = testDb();

/**
 * Supabase exposes the public schema over its REST API to anyone holding the publishable key.
 * Every table must have RLS on with no policies, so only our server (which connects as the
 * database owner) can read or write.
 */
describe("row level security", () => {
  it("is enabled on every table in the public schema", async () => {
    const rows = await db.execute<{ relname: string; relrowsecurity: boolean }>(sql`
      SELECT c.relname, c.relrowsecurity FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
    `);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.filter((r) => !r.relrowsecurity).map((r) => r.relname)).toEqual([]);
  });

  it("hides everything from the anon role", async () => {
    await db
      .insert(schema.systemEvents)
      .values({ level: "info", source: "test", message: "visible to server only" });
    const seen = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE anon`);
      return tx.execute(sql`SELECT count(*)::int AS n FROM system_events`);
    });
    expect(seen[0]).toEqual({ n: 0 });
  });
});
