import { resolve } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { createDb } from "../src/db/client";

/**
 * Integration tests run against a real Postgres. Set TEST_DATABASE_URL to a server you can create
 * databases on (CI uses a service container). A fresh database is created for each run.
 */
export default async function setup() {
  const admin = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5433/postgres";
  const name = "bac_test";
  const root = postgres(admin, { max: 1, onnotice: () => {} });
  await root.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await root.unsafe(`CREATE DATABASE ${name}`);
  await root.end();

  const url = new URL(admin);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();

  const { db, sql } = createDb(url.toString(), 1);
  // Supabase roles, so RLS behaves as it does in production.
  await sql.unsafe(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    END $$;
  `);
  await migrate(db, { migrationsFolder: resolve("db/migrations") });
  await sql.unsafe("GRANT USAGE ON SCHEMA public TO anon, authenticated");
  await sql.unsafe(
    "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated",
  );
  await sql.end();
}
