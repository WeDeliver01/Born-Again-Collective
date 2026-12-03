import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "@/db/client";

/** Apply pending SQL migrations. Run before every deploy: `node dist/migrate.mjs`. */
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const folder = [resolve("db/migrations"), resolve(import.meta.dirname ?? ".", "../db/migrations")].find(
    existsSync,
  );
  if (!folder) throw new Error("db/migrations folder not found");
  const { db, sql } = createDb(url, 1);
  await migrate(db, { migrationsFolder: folder });
  await sql.end();
  console.log("Migrations applied.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
