import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;
/** A database handle or an open transaction: services accept either so callers control atomicity. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

const globalForDb = globalThis as unknown as { __bacSql?: postgres.Sql; __bacDb?: Db };

/**
 * Prepared statements halve the round trips for every query with parameters: without them the
 * driver asks the database to describe each statement before running it. They work on a direct
 * connection and on Supabase's Session pooler, but not on its Transaction pooler (port 6543).
 */
export function supportsPreparedStatements(url: string): boolean {
  if (process.env.DATABASE_PREPARE === "false") return false;
  try {
    return new URL(url).port !== "6543";
  } catch {
    return false;
  }
}

export function createDb(url: string, max = 10): { db: Db; sql: postgres.Sql } {
  const prepare = supportsPreparedStatements(url);
  const sql = postgres(url, {
    max,
    prepare,
    // Opening a connection to a distant database costs several round trips (TLS, sign-in), so
    // keep the ones we have. The driver still replaces each connection within the hour.
    idle_timeout: 0,
    onnotice: () => {},
  });
  return { db: drizzle(prepare ? alwaysPrepare(sql) : sql, { schema }), sql };
}

/**
 * Drizzle asks for an unnamed statement unless a query is given a name, which costs the extra
 * round trip described above on every query. This hands drizzle a client that lets the driver
 * prepare and reuse statements per connection instead, inside transactions too.
 */
function alwaysPrepare<T extends postgres.Sql | postgres.TransactionSql>(client: T): T {
  return new Proxy(client, {
    get(target, prop) {
      if (prop === "unsafe")
        return (
          query: string,
          params?: postgres.ParameterOrJSON<never>[],
          opts?: postgres.UnsafeQueryOptions,
        ) => target.unsafe(query, params, { ...opts, prepare: true });
      if (prop === "begin" || prop === "savepoint")
        return (...args: unknown[]) => {
          const fn = args.pop() as (tx: postgres.TransactionSql) => unknown;
          const method = (target as unknown as Record<string, (...a: unknown[]) => unknown>)[prop];
          return method!.call(target, ...args, (tx: postgres.TransactionSql) => fn(alwaysPrepare(tx)));
        };
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** The process-wide database handle. Reused across hot reloads in development. */
export function getDb(): Db {
  if (!globalForDb.__bacDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const { db, sql } = createDb(url);
    globalForDb.__bacDb = db;
    globalForDb.__bacSql = sql;
  }
  return globalForDb.__bacDb;
}

/** True for the process-wide handle (not a transaction, not a test database): safe to serve from cache. */
export function isSharedDb(db: unknown): boolean {
  return db !== undefined && db === globalForDb.__bacDb;
}

/** The raw driver behind getDb(), for LISTEN. */
export function getSql(): postgres.Sql {
  getDb();
  return globalForDb.__bacSql!;
}

export { schema };
