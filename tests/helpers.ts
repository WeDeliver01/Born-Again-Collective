import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { createDb, type Db } from "@/db/client";
import { buildKeyring } from "@/server/crypto/secretbox";

let handle: ReturnType<typeof createDb> | undefined;

export function testDb(): Db {
  if (!handle) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL not set by global setup");
    handle = createDb(url, 5);
  }
  return handle.db;
}

export async function resetTables(db: Db, tables: string[]): Promise<void> {
  await db.execute(sql.raw(`TRUNCATE ${tables.join(", ")} RESTART IDENTITY CASCADE`));
}

export function randomKey(): string {
  return randomBytes(32).toString("base64");
}

export function testKeyring(previous?: string) {
  return buildKeyring(randomKey(), previous);
}

export const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "admin@example.com",
  ip: "127.0.0.1",
};
