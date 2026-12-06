import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { type Actor, audit } from "@/server/audit";
import { appKeyring, type Keyring, open, seal } from "@/server/crypto/secretbox";
import { UserError } from "@/server/errors";
import { enqueue } from "@/server/jobs/queue";
import { getIntegration, type IntegrationDefinition, type IntegrationKey, integrations } from "./registry";

export class IntegrationInputError extends UserError {}

/** What the admin may see about an integration. Never contains a secret. */
export interface IntegrationView {
  key: string;
  enabled: boolean;
  mode: "live" | "sandbox";
  publicConfig: Record<string, string>;
  secretHints: Record<string, string>;
  configured: boolean;
  missing: string[];
  lastSuccessAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  updatedAt: Date | null;
}

/** Decrypted configuration, for server-side provider code only. */
export interface IntegrationCredentials {
  enabled: boolean;
  mode: "live" | "sandbox";
  config: Record<string, string>;
}

export interface IntegrationUpdate {
  enabled: boolean;
  mode?: "live" | "sandbox";
  /** Non-secret fields. */
  publicConfig: Record<string, string>;
  /** Secret fields. A blank or missing value keeps what is saved. */
  secrets: Record<string, string | undefined>;
  /** Secret field names to clear. */
  clearSecrets?: string[];
}

/**
 * Work to queue when an integration is switched on. Operandis gets every past order (paged, see
 * `src/server/analytics/operandis.ts`) and the catalogue.
 */
const onEnable: Partial<Record<string, (db: DbOrTx) => Promise<void>>> = {
  operandis: async (db) => {
    await enqueue(db, "operandis.backfill", { run: randomUUID() });
    await enqueue(db, "operandis.products", {});
  },
};

function hint(value: string): string {
  return value.length <= 4 ? "••••" : `••••${value.slice(-4)}`;
}

function missingFields(
  def: IntegrationDefinition,
  pub: Record<string, string>,
  hints: Record<string, string>,
) {
  return def.fields
    .filter((f) => f.required && !(f.secret ? hints[f.name] : pub[f.name]?.trim()))
    .map((f) => f.label);
}

function requireDefinition(key: string): IntegrationDefinition {
  const def = getIntegration(key);
  if (!def) throw new IntegrationInputError(`Unknown integration: ${key}`);
  return def;
}

export async function getIntegrationView(db: DbOrTx, key: string): Promise<IntegrationView> {
  const [row] = await db
    .select()
    .from(schema.integrationConfigs)
    .where(eq(schema.integrationConfigs.integration, key));
  return toView(key, row);
}

/** Every integration's view in one query, in registry order. */
export async function listIntegrationViews(db: DbOrTx): Promise<IntegrationView[]> {
  const rows = await db.select().from(schema.integrationConfigs);
  return integrations.map((d) =>
    toView(
      d.key,
      rows.find((r) => r.integration === d.key),
    ),
  );
}

function toView(
  key: string,
  row: typeof schema.integrationConfigs.$inferSelect | undefined,
): IntegrationView {
  const def = requireDefinition(key);
  const publicConfig = (row?.publicConfig ?? {}) as Record<string, string>;
  const secretHints = (row?.secretHints ?? {}) as Record<string, string>;
  const missing = missingFields(def, publicConfig, secretHints);
  return {
    key,
    enabled: row?.enabled ?? false,
    mode: row?.mode ?? "live",
    publicConfig,
    secretHints,
    configured: missing.length === 0,
    missing,
    lastSuccessAt: row?.lastSuccessAt ?? null,
    lastError: row?.lastError ?? null,
    lastErrorAt: row?.lastErrorAt ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

/**
 * Save an integration. Secrets are merged: a blank field keeps the saved value, so the admin never
 * has to re-enter a key to change an unrelated setting. The audit entry records which fields
 * changed and their hints, never their values.
 */
export async function saveIntegration(
  db: DbOrTx,
  actor: Actor,
  key: IntegrationKey | string,
  update: IntegrationUpdate,
  keyring: Keyring = appKeyring(),
): Promise<IntegrationView> {
  const def = requireDefinition(key);
  const fieldErrors: Record<string, string> = {};
  const publicConfig: Record<string, string> = {};
  for (const field of def.fields.filter((f) => !f.secret)) {
    const value = (update.publicConfig[field.name] ?? "").trim();
    if (value.length > 500) fieldErrors[field.name] = "Too long";
    if (value && field.type === "number" && !/^\d+$/.test(value))
      fieldErrors[field.name] = "Must be a number";
    if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      fieldErrors[field.name] = "Must be an email address";
    if (value && field.type === "url" && !URL.canParse(value))
      fieldErrors[field.name] = "Must be a web address";
    if (value && field.type === "url" && URL.canParse(value) && new URL(value).protocol !== "https:")
      fieldErrors[field.name] = "Must start with https://";
    if (value) publicConfig[field.name] = value;
  }

  const [row] = await db
    .select()
    .from(schema.integrationConfigs)
    .where(eq(schema.integrationConfigs.integration, key));
  const existingSecrets: Record<string, string> = row?.secretsCiphertext
    ? JSON.parse(open(keyring, row.secretsCiphertext, `integration:${key}`))
    : {};
  const existingHints = (row?.secretHints ?? {}) as Record<string, string>;

  const secrets = { ...existingSecrets };
  const hints = { ...existingHints };
  const changedSecrets: string[] = [];
  for (const field of def.fields.filter((f) => f.secret)) {
    if (update.clearSecrets?.includes(field.name)) {
      if (secrets[field.name]) changedSecrets.push(field.name);
      delete secrets[field.name];
      delete hints[field.name];
      continue;
    }
    const incoming = update.secrets[field.name]?.trim();
    if (!incoming) continue;
    if (incoming.length > 4_000) {
      fieldErrors[field.name] = "Too long";
      continue;
    }
    if (incoming !== secrets[field.name]) changedSecrets.push(field.name);
    secrets[field.name] = incoming;
    hints[field.name] = hint(incoming);
  }
  if (key === "operandis" && publicConfig.ordersUrl && !fieldErrors.ordersUrl) {
    if (!/\/ingest\/orders\/?$/.test(publicConfig.ordersUrl))
      fieldErrors.ordersUrl = "Paste the orders address, ending in /ingest/orders";
  }
  if (Object.keys(fieldErrors).length)
    throw new IntegrationInputError("Some fields are invalid", fieldErrors);

  const missing = missingFields(def, publicConfig, hints);
  if (update.enabled && missing.length) {
    throw new IntegrationInputError(
      `Cannot switch on ${def.name} until these are filled in: ${missing.join(", ")}`,
    );
  }

  const mode = def.hasModes ? (update.mode ?? row?.mode ?? "live") : "live";
  const secretsCiphertext = Object.keys(secrets).length
    ? seal(keyring, JSON.stringify(secrets), `integration:${key}`)
    : null;
  const values = {
    enabled: update.enabled,
    mode,
    publicConfig,
    secretsCiphertext,
    secretHints: hints,
    updatedAt: new Date(),
    updatedBy: actor.id,
  };
  await db
    .insert(schema.integrationConfigs)
    .values({ integration: key, ...values })
    .onConflictDoUpdate({ target: schema.integrationConfigs.integration, set: values });

  // In the same transaction, so a save that rolls back queues nothing.
  if (update.enabled && !row?.enabled) await onEnable[key]?.(db);

  await audit(db, actor, {
    action: "integration.updated",
    entityType: "integration",
    entityId: key,
    before: row
      ? { enabled: row.enabled, mode: row.mode, publicConfig: row.publicConfig, secretHints: existingHints }
      : null,
    after: {
      enabled: update.enabled,
      mode,
      publicConfig,
      secretHints: hints,
      secretsChanged: changedSecrets,
    },
  });
  return getIntegrationView(db, key);
}

/** Whether an integration is switched on, without decrypting anything. */
export async function isIntegrationEnabled(db: DbOrTx, key: IntegrationKey): Promise<boolean> {
  const [row] = await db
    .select({ enabled: schema.integrationConfigs.enabled })
    .from(schema.integrationConfigs)
    .where(eq(schema.integrationConfigs.integration, key));
  return row?.enabled ?? false;
}

/** Decrypted credentials for provider code on the server. Returns null when not configured or off. */
export async function getIntegrationCredentials(
  db: DbOrTx,
  key: IntegrationKey,
  keyring: Keyring = appKeyring(),
): Promise<IntegrationCredentials | null> {
  const creds = await getStoredCredentials(db, key, keyring);
  return creds?.enabled ? creds : null;
}

/**
 * Stored credentials whether or not the integration is switched on. Webhook verification uses
 * this: switching a gateway off must not lose the notification for a payment already made.
 */
export async function getStoredCredentials(
  db: DbOrTx,
  key: IntegrationKey,
  keyring: Keyring = appKeyring(),
): Promise<IntegrationCredentials | null> {
  const [row] = await db
    .select()
    .from(schema.integrationConfigs)
    .where(eq(schema.integrationConfigs.integration, key));
  if (!row) return null;
  const secrets: Record<string, string> = row.secretsCiphertext
    ? JSON.parse(open(keyring, row.secretsCiphertext, `integration:${key}`))
    : {};
  return {
    enabled: row.enabled,
    mode: row.mode,
    config: { ...(row.publicConfig as Record<string, string>), ...secrets },
  };
}

/** Record the outcome of a call so the integrations page can show health. */
export async function markIntegrationResult(db: DbOrTx, key: string, error: string | null): Promise<void> {
  await db
    .update(schema.integrationConfigs)
    .set(
      error
        ? { lastError: error.slice(0, 1_000), lastErrorAt: new Date() }
        : { lastSuccessAt: new Date(), lastError: null },
    )
    .where(eq(schema.integrationConfigs.integration, key));
}
