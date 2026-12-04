import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/**
 * People who can sign in to /admin. `user_id` is the Supabase Auth user id. Only `super_admin`
 * exists at launch; the column is here so roles can be added without a migration of meaning.
 */
export const staffMembers = pgTable("staff_members", {
  userId: uuid("user_id").primaryKey(),
  email: text("email").notNull(),
  role: text("role", { enum: ["super_admin"] })
    .notNull()
    .default("super_admin"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}).enableRLS();

/** Business rules and store settings. One row per key, value validated by the settings registry. */
export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
}).enableRLS();

/**
 * Third-party integrations configured in the admin. Non-secret fields are plain JSON; secret
 * fields are one AES-256-GCM ciphertext of a JSON object. `secret_hints` holds the last four
 * characters of each secret so the admin can recognise what is saved without seeing it.
 */
export const integrationConfigs = pgTable("integration_configs", {
  integration: text("integration").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  mode: text("mode", { enum: ["live", "sandbox"] })
    .notNull()
    .default("live"),
  publicConfig: jsonb("public_config").notNull().default({}),
  secretsCiphertext: text("secrets_ciphertext"),
  secretHints: jsonb("secret_hints").notNull().default({}),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
}).enableRLS();

/** Who changed what. Append-only. Never holds a secret value. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorId: uuid("actor_id"),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    ip: inet("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_created_idx").on(t.createdAt),
  ],
).enableRLS();

/**
 * Background work, drained by the worker with FOR UPDATE SKIP LOCKED. Written in the same
 * transaction as the change that needs it, so a job is never lost and never runs for a change that
 * rolled back. `dedupe_key` makes enqueueing the same business fact twice a no-op.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull().default({}),
    status: text("status", { enum: ["pending", "running", "done", "dead"] })
      .notNull()
      .default("pending"),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: smallint("attempts").notNull().default(0),
    maxAttempts: smallint("max_attempts").notNull().default(8),
    lastError: text("last_error"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    dedupeKey: text("dedupe_key"),
    createdAt: createdAt(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("jobs_due_idx").on(t.runAt).where(sql`status = 'pending'`),
    uniqueIndex("jobs_dedupe_idx").on(t.dedupeKey),
    index("jobs_status_idx").on(t.status, t.createdAt),
  ],
).enableRLS();

/** Every inbound webhook, stored before it is processed so it can be inspected and replayed. */
export const webhookInbox = pgTable(
  "webhook_inbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    source: text("source").notNull(),
    eventId: text("event_id"),
    headers: jsonb("headers").notNull(),
    body: text("body").notNull(),
    sourceIp: inet("source_ip"),
    status: text("status", { enum: ["received", "processed", "rejected", "failed"] })
      .notNull()
      .default("received"),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("webhook_inbox_source_event_idx").on(t.source, t.eventId),
    index("webhook_inbox_received_idx").on(t.receivedAt),
  ],
).enableRLS();

/** Outbound calls to payment, courier, email and WhatsApp providers. Bodies are redacted. */
export const apiCallLog = pgTable(
  "api_call_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    integration: text("integration").notNull(),
    operation: text("operation").notNull(),
    method: text("method").notNull(),
    url: text("url").notNull(),
    statusCode: integer("status_code"),
    durationMs: integer("duration_ms").notNull(),
    ok: boolean("ok").notNull(),
    requestBody: jsonb("request_body"),
    responseBody: jsonb("response_body"),
    error: text("error"),
    correlationId: text("correlation_id"),
    createdAt: createdAt(),
  },
  (t) => [
    index("api_call_log_created_idx").on(t.createdAt),
    index("api_call_log_integration_idx").on(t.integration),
  ],
).enableRLS();

/** Every email and WhatsApp message, with delivery status. */
export const notificationsLog = pgTable(
  "notifications_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    channel: text("channel", { enum: ["email", "whatsapp"] }).notNull(),
    template: text("template").notNull(),
    recipient: text("recipient").notNull(),
    subject: text("subject"),
    status: text("status", { enum: ["queued", "sent", "failed"] })
      .notNull()
      .default("queued"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    relatedType: text("related_type"),
    relatedId: text("related_id"),
    createdAt: createdAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("notifications_log_created_idx").on(t.createdAt)],
).enableRLS();

/** Things an operator should see: errors, warnings, notable changes. */
export const systemEvents = pgTable(
  "system_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    level: text("level", { enum: ["info", "warning", "error"] }).notNull(),
    source: text("source").notNull(),
    message: text("message").notNull(),
    context: jsonb("context"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("system_events_created_idx").on(t.createdAt)],
).enableRLS();

/** Store owner's wording for customer emails and messages. Missing rows use the defaults in code. */
export const notificationTemplates = pgTable("notification_templates", {
  key: text("key").primaryKey(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/**
 * Fixed-window counters for rate limits on public actions (src/server/rate-limit.ts). Kept in
 * Postgres so limits hold across restarts and every app process; old windows are pruned daily.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull(),
  },
  (t) => [index("rate_limits_window_idx").on(t.windowStart)],
).enableRLS();

/**
 * One row per critical submission (place order, pay, refund) so a double click or a resent request
 * runs the operation once and the repeat gets the first result (src/server/idempotency.ts). Only
 * successful results are kept; rows are pruned daily.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    key: text("key").primaryKey(),
    status: text("status", { enum: ["running", "done"] })
      .notNull()
      .default("running"),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idempotency_keys_created_idx").on(t.createdAt)],
).enableRLS();
