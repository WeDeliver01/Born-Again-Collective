import { getSql, isSharedDb } from "@/db/client";
import { logger } from "@/server/logger";

/**
 * In-memory cache for data that is read on almost every request and changes rarely: settings,
 * theme, menus, catalogue, pages, admin access. The database is far away (Supabase in Europe, the
 * server in South Africa), so every query costs a round trip; this removes most of them.
 *
 * Correctness comes from the database, not from remembering to invalidate: triggers on the tables
 * below send `NOTIFY bac_cache, '<table>'` when a change commits (migration 0007), and every
 * process listening drops what depends on that table. Entries also expire after their TTL in case
 * a notice is missed, and while the listener is not connected nothing is kept beyond a few seconds.
 *
 * Only reads through the shared handle (getDb) are cached. Transactions always read the database,
 * so prices, stock and rules used to place an order or take a payment are never served from here.
 */
export const CACHE_TABLES = [
  "settings",
  "staff_members",
  "media",
  "size_guides",
  "packaging",
  "navigation_menus",
  "products",
  "product_options",
  "variants",
  "product_images",
  "collections",
  "collection_products",
  "price_breaks",
  "baptism_quotes",
  "gift_box_items",
  "product_addons",
  "reviews",
  "pages",
  "announcements",
  "faqs",
  "notification_templates",
] as const;
export type CacheTable = (typeof CACHE_TABLES)[number];

/** Everything a product card or product page is built from. */
export const CATALOG_TABLES: CacheTable[] = [
  "products",
  "product_options",
  "variants",
  "product_images",
  "media",
  "collections",
  "collection_products",
  "price_breaks",
  "baptism_quotes",
  "gift_box_items",
  "product_addons",
  "reviews",
  "size_guides",
];

const MAX_ENTRIES = 1_000;
const UNCONFIRMED_TTL_MS = 3_000;

interface Entry {
  value: unknown;
  expires: number;
  deps: readonly CacheTable[];
}

interface State {
  entries: Map<string, Entry>;
  inflight: Map<string, Promise<unknown>>;
  versions: Map<string, number>;
  epoch: number;
  listener: "off" | "starting" | "on" | "failed";
  hits: number;
  misses: number;
}

// One cache per process, shared by every bundle that imports this module.
const g = globalThis as unknown as { __bacCache?: State };
g.__bacCache ??= {
  entries: new Map(),
  inflight: new Map(),
  versions: new Map(),
  epoch: 0,
  listener: "off",
  hits: 0,
  misses: 0,
};
const state: State = g.__bacCache;

function snapshot(deps: readonly CacheTable[]): string {
  return `${state.epoch}:${deps.map((d) => state.versions.get(d) ?? 0).join(",")}`;
}

/** Drop everything that depends on these tables, in this process. */
export function invalidate(...tables: string[]): void {
  for (const t of tables) state.versions.set(t, (state.versions.get(t) ?? 0) + 1);
  for (const [key, e] of state.entries) if (e.deps.some((d) => tables.includes(d))) state.entries.delete(key);
}

/** Drop everything in this process (after an admin change, or when the listener reconnects). */
export function invalidateAll(): void {
  state.epoch++;
  state.entries.clear();
}

function startListener(): void {
  if (state.listener !== "off") return;
  state.listener = "starting";
  getSql()
    .listen(
      "bac_cache",
      (table) => invalidate(table),
      () => {
        // Runs on the first connection and on every reconnect: notices may have been missed.
        invalidateAll();
        state.listener = "on";
      },
    )
    .catch((err) => {
      state.listener = "failed";
      logger.warn({ err }, "cache listener could not start; cached data expires after a few seconds");
    });
}

/**
 * Return the cached value for `key`, or load it once (concurrent callers share the same load).
 * `deps` lists the tables the value is built from.
 */
export async function cached<T>(
  key: string,
  deps: readonly CacheTable[],
  ttlMs: number,
  load: () => Promise<T>,
): Promise<T> {
  startListener();
  const now = Date.now();
  const hit = state.entries.get(key);
  if (hit && hit.expires > now) {
    state.hits++;
    // A copy, so a page that sorts or edits what it was given cannot change it for everyone else.
    return structuredClone(hit.value) as T;
  }
  const running = state.inflight.get(key);
  if (running) return running.then((v) => structuredClone(v)) as Promise<T>;
  state.misses++;
  const before = snapshot(deps);
  const p = load()
    .then((value) => {
      // A change committed while loading: serve this value once, but do not keep it.
      if (snapshot(deps) === before) {
        const ttl = state.listener === "on" ? ttlMs : Math.min(ttlMs, UNCONFIRMED_TTL_MS);
        state.entries.set(key, { value: structuredClone(value), deps, expires: Date.now() + ttl });
        if (state.entries.size > MAX_ENTRIES) state.entries.delete(state.entries.keys().next().value!);
      }
      return value;
    })
    .finally(() => state.inflight.delete(key));
  state.inflight.set(key, p);
  return p;
}

/** `load()` through the cache when `db` is the shared handle, straight from the database otherwise. */
export function viaCache<T>(
  db: unknown,
  key: string,
  deps: readonly CacheTable[],
  ttlMs: number,
  load: () => Promise<T>,
): Promise<T> {
  return isSharedDb(db) ? cached(key, deps, ttlMs, load) : load();
}

export function cacheStats() {
  return { entries: state.entries.size, hits: state.hits, misses: state.misses, listener: state.listener };
}

/** For tests. */
export function resetCache(): void {
  state.entries.clear();
  state.inflight.clear();
  state.versions.clear();
  state.epoch = 0;
  state.hits = 0;
  state.misses = 0;
}
