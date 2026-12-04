import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb, getSql, schema } from "@/db/client";
import { cached, cacheStats, invalidate, resetCache, viaCache } from "@/server/cache";
import { getSetting, updateSetting } from "@/server/settings/service";
import { actor, testDb } from "./helpers";

const db = testDb();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(check: () => boolean, ms = 3_000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await wait(20);
  return check();
}

beforeAll(async () => {
  // Connecting the listener clears the cache (notices may have been missed), so connect first.
  await cached("warm-up", ["settings"], 1, async () => 0);
  await until(() => cacheStats().listener === "on");
});
beforeEach(async () => {
  await db.execute(sql`TRUNCATE settings, audit_log RESTART IDENTITY CASCADE`);
  await wait(150); // let the truncate's own change notice arrive
  resetCache();
});
afterAll(async () => {
  await getSql().end();
});

describe("cache", () => {
  it("loads once, shares concurrent loads and returns copies", async () => {
    let loads = 0;
    const load = async () => {
      loads++;
      await wait(20);
      return { list: [3, 1, 2] };
    };
    const [a, b] = await Promise.all([
      cached("k", ["products"], 60_000, load),
      cached("k", ["products"], 60_000, load),
    ]);
    expect(loads).toBe(1);
    a.list.sort();
    const c = await cached("k", ["products"], 60_000, load);
    expect(c.list).toEqual([3, 1, 2]);
    expect(b.list).toEqual([3, 1, 2]);
    expect(loads).toBe(1);
  });

  it("drops entries that depend on a changed table, and keeps others", async () => {
    let n = 0;
    const load = async () => ++n;
    await cached("p", ["products"], 60_000, load);
    await cached("m", ["navigation_menus"], 60_000, load);
    invalidate("products");
    expect(await cached("p", ["products"], 60_000, load)).toBe(3);
    expect(await cached("m", ["navigation_menus"], 60_000, load)).toBe(2);
  });

  it("does not keep a value loaded while its table changed", async () => {
    let n = 0;
    const first = cached("x", ["settings"], 60_000, async () => {
      await wait(30);
      return ++n;
    });
    invalidate("settings");
    expect(await first).toBe(1);
    expect(await cached("x", ["settings"], 60_000, async () => ++n)).toBe(2);
  });

  it("never caches reads inside a transaction or on another handle", async () => {
    let n = 0;
    await viaCache(db, "t", ["settings"], 60_000, async () => ++n);
    await viaCache(db, "t", ["settings"], 60_000, async () => ++n);
    expect(n).toBe(2);
  });

  it("serves settings from memory and drops them when the database announces a change", async () => {
    const shared = getDb();
    expect((await getSetting(shared, "store.profile")).name).toBe("Born Again Collective");
    const misses = cacheStats().misses;
    await getSetting(shared, "store.profile");
    await getSetting(shared, "orders.limits");
    expect(cacheStats().misses).toBe(misses);

    // A change from another connection (the worker, another admin) reaches this process.
    const profile = await getSetting(db, "store.profile");
    await updateSetting(db, actor, "store.profile", { ...profile, name: "Renamed Store" });
    expect(await until(() => cacheStats().entries === 0)).toBe(true);
    expect((await getSetting(shared, "store.profile")).name).toBe("Renamed Store");
    await db.delete(schema.settings);
  });
});
