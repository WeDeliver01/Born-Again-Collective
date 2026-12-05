import { createDb } from "@/db/client";
import { updateCourierCopy } from "@/server/content/pudo-copy";

/**
 * Rewrite store copy that still names The Courier Guy (policy pages, home page, FAQs,
 * announcements, message templates) now that Pudo is the only courier. Safe to run again.
 *
 *   docker compose -f compose.prod.yml run --rm migrate node dist/scripts/pudo-copy.mjs [--dry-run]
 */
async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { db, sql } = createDb(url, 1);
  try {
    const report = await db.transaction((tx) =>
      updateCourierCopy(tx, { id: null, email: "cli:pudo-copy" }, { dryRun }),
    );
    console.log(report.changed.length ? (dryRun ? "Would update:" : "Updated:") : "Nothing to update.");
    for (const c of report.changed) console.log(`  ${c}`);
    if (report.check.length) {
      console.log("Still names The Courier Guy, edit by hand:");
      for (const c of report.check) console.log(`  ${c}`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
