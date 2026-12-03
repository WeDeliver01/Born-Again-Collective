import "server-only";
import { eq } from "drizzle-orm";
import { type DbOrTx, schema, type Tx } from "@/db/client";
import { env } from "@/env";
import { logger } from "@/server/logger";
import { recordSystemEvent } from "@/server/system-events";

const T = schema;

export interface Delivery {
  headers: Record<string, string>;
  body: string;
  sourceIp: string | null;
  /** True when an admin replays a stored delivery: replay-window checks are skipped. */
  replay?: boolean;
}

export interface VerifiedEvent {
  /** The provider's own id for this event, used to process each one once. */
  eventId: string;
  /** Apply the event inside a transaction. Returns a short note for the inbox. */
  apply(tx: Tx): Promise<string>;
}

export interface WebhookSource {
  source: string;
  /**
   * Prove the delivery came from the provider and parse it. Throw WebhookRejected when it did not
   * (the provider gets 401 and the row is kept as rejected). Any other error means "try again":
   * the provider gets 503 and redelivers.
   */
  verify(db: DbOrTx, d: Delivery): Promise<VerifiedEvent>;
}

export class WebhookRejected extends Error {}

/** Our webhook endpoint for a provider, from APP_URL. */
export function webhookUrl(source: string): string {
  return `${env().APP_URL}/api/webhooks/${source}`;
}

const sources = new Map<string, WebhookSource>();

export function registerWebhookSource(s: WebhookSource) {
  sources.set(s.source, s);
}

export function hasWebhookSource(source: string) {
  return sources.has(source);
}

/** Headers worth keeping for diagnosis. Cookies and authorization are never stored. */
const DROP_HEADERS = /^(cookie|authorization|proxy-authorization)$/i;

export function headersForInbox(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((value, key) => {
    if (!DROP_HEADERS.test(key)) out[key.toLowerCase()] = value.slice(0, 2_000);
  });
  return out;
}

export interface WebhookOutcome {
  httpStatus: number;
  status: "processed" | "rejected" | "failed";
  note: string;
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}

/**
 * Store a delivery first, then verify and apply it. The stored row is the record of what arrived,
 * whatever happens next, and an admin can replay it from Logs.
 */
export async function receiveWebhook(
  db: DbOrTx,
  source: string,
  d: Omit<Delivery, "replay">,
): Promise<WebhookOutcome> {
  const [row] = await db
    .insert(T.webhookInbox)
    .values({ source, headers: d.headers, body: d.body, sourceIp: d.sourceIp })
    .returning({ id: T.webhookInbox.id });
  return processInbox(db, row!.id);
}

/**
 * Verify and apply one stored delivery. Each provider event is applied once: the event id is
 * claimed on the inbox row in the same transaction that applies it, so a second delivery of the
 * same event rolls back and is marked as a duplicate.
 */
export async function processInbox(
  db: DbOrTx,
  inboxId: number,
  opts: { replay?: boolean } = {},
): Promise<WebhookOutcome> {
  const [row] = await db.select().from(T.webhookInbox).where(eq(T.webhookInbox.id, inboxId));
  if (!row) return { httpStatus: 404, status: "failed", note: "Not found" };
  const src = sources.get(row.source);
  const finish = async (status: WebhookOutcome["status"], note: string) => {
    await db
      .update(T.webhookInbox)
      .set({ status, error: status === "processed" ? null : note.slice(0, 1_000), processedAt: new Date() })
      .where(eq(T.webhookInbox.id, inboxId));
  };
  if (!src) {
    await finish("rejected", `No handler for ${row.source}`);
    return { httpStatus: 404, status: "rejected", note: "Unknown source" };
  }

  let event: VerifiedEvent;
  try {
    event = await src.verify(db, {
      headers: row.headers as Record<string, string>,
      body: row.body,
      sourceIp: row.sourceIp,
      replay: opts.replay,
    });
  } catch (err) {
    if (err instanceof WebhookRejected) {
      await finish("rejected", err.message);
      logger.warn({ source: row.source, inboxId, reason: err.message }, "webhook rejected");
      return { httpStatus: 401, status: "rejected", note: err.message };
    }
    const message = err instanceof Error ? err.message : String(err);
    await finish("failed", message);
    logger.error({ err, source: row.source, inboxId }, "webhook verification failed");
    return { httpStatus: 503, status: "failed", note: message };
  }

  const claim = (tx: DbOrTx) =>
    tx
      .update(T.webhookInbox)
      .set({ eventId: event.eventId, status: "processed", error: null, processedAt: new Date() })
      .where(eq(T.webhookInbox.id, inboxId));
  try {
    const note = await (db as Tx).transaction(async (tx) => {
      await claim(tx);
      return event.apply(tx);
    });
    if (note)
      await db
        .update(T.webhookInbox)
        .set({ error: note.slice(0, 1_000) })
        .where(eq(T.webhookInbox.id, inboxId));
    return { httpStatus: 200, status: "processed", note };
  } catch (err) {
    if (isUniqueViolation(err)) {
      await finish("processed", `Duplicate delivery of ${event.eventId}; already applied.`);
      return { httpStatus: 200, status: "processed", note: "Duplicate" };
    }
    const message = err instanceof Error ? err.message : String(err);
    await finish("failed", message);
    logger.error({ err, source: row.source, inboxId }, "webhook processing failed");
    await recordSystemEvent(
      db,
      "error",
      `webhook.${row.source}`,
      "A payment notification could not be applied",
      {
        inboxId,
        error: message.slice(0, 300),
      },
    );
    return { httpStatus: 500, status: "failed", note: message };
  }
}
