import { type DbOrTx, schema } from "@/db/client";
import { logger } from "@/server/logger";

const SECRET_KEYS = /pass|secret|token|key|authori[sz]ation|card|cvv|signature/i;

/** Copy of a JSON body with anything that looks like a credential replaced, for the API call log. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[deep]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_KEYS.test(k) ? "[redacted]" : redact(v, depth + 1),
      ]),
    );
  }
  if (typeof value === "string" && value.length > 2_000) return `${value.slice(0, 2_000)}…`;
  return value;
}

/** A URL for the call log, with credentials in the query string (key, api_key, token...) hidden. */
export function redactUrl(url: string): string {
  return url.replace(/([?&](?:[a-z_]*key|token|secret|signature)=)[^&]+/gi, "$1[redacted]");
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly body: unknown,
  ) {
    super(message);
  }
}

export interface ApiRequest {
  integration: string;
  operation: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  /** Sent as JSON unless `rawBody` is given. */
  body?: unknown;
  rawBody?: string;
  timeoutMs?: number;
  correlationId?: string;
}

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  data: T;
  text: string;
}

/**
 * Call a provider API with a timeout and record the call (headers never, bodies redacted) in
 * `api_call_log`. Network failures and timeouts throw ProviderError with status null.
 */
export async function callApi<T = unknown>(db: DbOrTx, req: ApiRequest): Promise<ApiResponse<T>> {
  const started = Date.now();
  let status: number | null = null;
  let text = "";
  let error: string | null = null;
  try {
    const res = await fetch(req.url, {
      method: req.method,
      headers: {
        accept: "application/json",
        ...(req.body !== undefined && req.rawBody === undefined
          ? { "content-type": "application/json" }
          : {}),
        ...req.headers,
      },
      body: req.rawBody ?? (req.body === undefined ? undefined : JSON.stringify(req.body)),
      signal: AbortSignal.timeout(req.timeoutMs ?? 15_000),
    });
    status = res.status;
    text = await res.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // Not JSON; keep the text.
    }
    if (!res.ok) error = `HTTP ${res.status}`;
    return { status: res.status, ok: res.ok, data: data as T, text };
  } catch (err) {
    error = err instanceof Error ? (err.name === "TimeoutError" ? "Timed out" : err.message) : String(err);
    throw new ProviderError(`${req.integration} ${req.operation}: ${error}`, null, null);
  } finally {
    let responseBody: unknown = null;
    try {
      responseBody = text ? redact(JSON.parse(text)) : null;
    } catch {
      responseBody = text ? { text: text.slice(0, 1_000) } : null;
    }
    const requestBody =
      req.rawBody !== undefined
        ? { raw: "[form or signed body]" }
        : req.body === undefined
          ? null
          : redact(req.body);
    await db
      .insert(schema.apiCallLog)
      .values({
        integration: req.integration,
        operation: req.operation,
        method: req.method,
        url: redactUrl(req.url),
        statusCode: status,
        durationMs: Date.now() - started,
        ok: error === null,
        requestBody: requestBody as object | null,
        responseBody: responseBody as object | null,
        error,
        correlationId: req.correlationId ?? null,
      })
      .catch((err) => logger.warn({ err }, "api call log write failed"));
  }
}
