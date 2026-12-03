import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { SETTING_KEYS, settingDefinitions } from "@/server/settings/registry";
import {
  getSetting,
  getSettingWithVersion,
  SettingConflictError,
  SettingValidationError,
  updateSetting,
} from "@/server/settings/service";
import { actor, resetTables, testDb } from "./helpers";

const db = testDb();

describe("settings", () => {
  beforeEach(() => resetTables(db, ["settings", "audit_log"]));

  it("every default passes its own schema", () => {
    for (const key of SETTING_KEYS) {
      const def = settingDefinitions[key];
      expect(def.schema.safeParse(def.default).success, key).toBe(true);
    }
  });

  it("returns the default when nothing is saved", async () => {
    expect(await getSetting(db, "orders.payment_window")).toEqual({ cardMinutes: 30, eftHours: 48 });
  });

  it("saves, versions and audits a change", async () => {
    const r1 = await updateSetting(db, actor, "orders.payment_window", { cardMinutes: 45, eftHours: 48 });
    expect(r1.version).toBe(1);
    const r2 = await updateSetting(db, actor, "orders.payment_window", { cardMinutes: 20, eftHours: 24 }, 1);
    expect(r2.version).toBe(2);
    expect(await getSetting(db, "orders.payment_window")).toEqual({ cardMinutes: 20, eftHours: 24 });

    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.entityId, "orders.payment_window"));
    expect(audits).toHaveLength(2);
    expect(audits[1]!.before).toEqual({ cardMinutes: 45, eftHours: 48 });
    expect(audits[1]!.after).toEqual({ cardMinutes: 20, eftHours: 24 });
    expect(audits[1]!.actorEmail).toBe("admin@example.com");
  });

  it("rejects invalid values with field paths", async () => {
    await expect(
      updateSetting(db, actor, "orders.payment_window", { cardMinutes: 1, eftHours: 48 }),
    ).rejects.toBeInstanceOf(SettingValidationError);
    try {
      await updateSetting(db, actor, "orders.numbering", { prefix: "ord" });
    } catch (e) {
      expect((e as SettingValidationError).issues[0]!.path).toBe("prefix");
    }
    expect((await getSettingWithVersion(db, "orders.numbering")).version).toBe(0);
  });

  it("refuses a stale write instead of overwriting someone else's change", async () => {
    await updateSetting(db, actor, "inventory.defaults", { lowStockThreshold: 3 });
    await updateSetting(db, actor, "inventory.defaults", { lowStockThreshold: 4 }, 1);
    await expect(
      updateSetting(db, actor, "inventory.defaults", { lowStockThreshold: 9 }, 1),
    ).rejects.toBeInstanceOf(SettingConflictError);
    expect(await getSetting(db, "inventory.defaults")).toEqual({ lowStockThreshold: 4 });
  });

  it("fills in fields added to a schema after a value was saved", async () => {
    await db.insert(schema.settings).values({ key: "tax.vat", value: { enabled: true } });
    expect(await getSetting(db, "tax.vat")).toEqual({ enabled: true, ratePercent: 15, vatNumber: "" });
  });
});
