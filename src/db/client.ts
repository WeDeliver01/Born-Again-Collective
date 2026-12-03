import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;
/** A database handle or an open transaction: services accept either so callers control atomicity. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

const globalForDb = globalThis as unknown as { __bacSql?: postgres.Sql; __bacDb?: Db };

export function createDb(url: string, max = 10): { db: Db; sql: postgres.Sql } {
  // `prepare: false` keeps us compatible with Supabase's transaction pooler.
  const sql = postgres(url, { max, prepare: false, idle_timeout: 30, onnotice: () => {} });
  return { db: drizzle(sql, { schema }), sql };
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

export { schema };
