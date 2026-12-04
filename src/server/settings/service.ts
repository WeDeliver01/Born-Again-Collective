import { eq, sql } from "drizzle-orm";
import { type DbOrTx, isSharedDb, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { cached } from "@/server/cache";
import { type SettingKey, type SettingValue, settingDefinitions } from "./registry";

export class SettingValidationError extends Error {
  constructor(
    readonly key: string,
    readonly issues: { path: string; message: string }[],
  ) {
    super(`Invalid value for ${key}`);
  }
}

export class SettingConflictError extends Error {
  constructor(readonly key: string) {
    super(`${key} was changed by someone else. Reload and try again.`);
  }
}

type SettingRow = { value: unknown; version: number; updatedAt: Date | null };

/** Every saved setting, one query, cached. Only for reads outside a transaction. */
function allSettings(db: DbOrTx): Promise<Map<string, SettingRow>> {
  return cached("settings:all", ["settings"], 60_000, async () => {
    const rows = await db
      .select({
        key: schema.settings.key,
        value: schema.settings.value,
        version: schema.settings.version,
        updatedAt: schema.settings.updatedAt,
      })
      .from(schema.settings);
    return new Map(rows.map((r) => [r.key, { value: r.value, version: r.version, updatedAt: r.updatedAt }]));
  });
}

/**
 * Read a setting. A stored value that no longer matches its schema (because the schema grew a
 * field) is merged over the default and re-validated, so a code change never breaks a page.
 * Outside a transaction it comes from the settings cache; inside one, from the database.
 */
export async function getSetting<K extends SettingKey>(db: DbOrTx, key: K): Promise<SettingValue<K>> {
  const def = settingDefinitions[key];
  let row: { value: unknown } | undefined;
  if (isSharedDb(db)) {
    row = (await allSettings(db)).get(key);
  } else {
    [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  }
  if (!row) return def.default as SettingValue<K>;
  const direct = def.schema.safeParse(row.value);
  if (direct.success) return direct.data as SettingValue<K>;
  const merged = def.schema.safeParse({ ...(def.default as object), ...(row.value as object) });
  return (merged.success ? merged.data : def.default) as SettingValue<K>;
}

export async function getSettingWithVersion<K extends SettingKey>(
  db: DbOrTx,
  key: K,
): Promise<{ value: SettingValue<K>; version: number; updatedAt: Date | null }> {
  if (isSharedDb(db)) {
    const row = (await allSettings(db)).get(key);
    return {
      value: await getSetting(db, key),
      version: row?.version ?? 0,
      updatedAt: row?.updatedAt ?? null,
    };
  }
  const [row] = await db
    .select({ version: schema.settings.version, updatedAt: schema.settings.updatedAt })
    .from(schema.settings)
    .where(eq(schema.settings.key, key));
  return { value: await getSetting(db, key), version: row?.version ?? 0, updatedAt: row?.updatedAt ?? null };
}

/**
 * Validate and save a setting, writing the before and after to the audit log. `expectedVersion`
 * gives optimistic locking: two admins editing the same rule cannot silently overwrite each other.
 */
export async function updateSetting<K extends SettingKey>(
  db: DbOrTx,
  actor: Actor,
  key: K,
  value: unknown,
  expectedVersion?: number,
): Promise<{ value: SettingValue<K>; version: number }> {
  const def = settingDefinitions[key];
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) {
    throw new SettingValidationError(
      key,
      parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  const before = await getSettingWithVersion(db, key);
  if (expectedVersion !== undefined && expectedVersion !== before.version) {
    throw new SettingConflictError(key);
  }
  const [row] = await db
    .insert(schema.settings)
    .values({ key, value: parsed.data, version: 1, updatedBy: actor.id })
    .onConflictDoUpdate({
      target: schema.settings.key,
      set: {
        value: parsed.data,
        version: sql`${schema.settings.version} + 1`,
        updatedAt: sql`now()`,
        updatedBy: actor.id,
      },
      setWhere: expectedVersion !== undefined ? eq(schema.settings.version, expectedVersion) : undefined,
    })
    .returning({ version: schema.settings.version });
  if (!row) throw new SettingConflictError(key);
  await audit(db, actor, {
    action: "setting.updated",
    entityType: "setting",
    entityId: key,
    before: before.version === 0 ? null : before.value,
    after: parsed.data,
  });
  return { value: parsed.data as SettingValue<K>, version: row.version };
}
