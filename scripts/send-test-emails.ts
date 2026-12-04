import { z } from "zod";
import { createDb } from "@/db/client";
import { sendTestTemplate } from "@/server/notifications/admin";
import { TEMPLATES } from "@/server/notifications/templates";

/**
 * Send every email template, filled with sample values, to one address through the email provider
 * set up in Admin > Integrations. Each send is recorded in Admin > Logs like any other email.
 *
 *   docker compose -f compose.prod.yml run --rm migrate node dist/scripts/send-test-emails.mjs you@example.com
 */
async function main() {
  const to = z.email().safeParse(process.argv[2]);
  if (!to.success) throw new Error("Usage: send-test-emails <email address>");
  const url = process.env.DATABASE_URL;
  const appUrl = process.env.APP_URL;
  if (!url || !appUrl) throw new Error("DATABASE_URL and APP_URL must be set");
  const { db, sql } = createDb(url, 1);
  let failed = 0;
  try {
    for (const t of TEMPLATES) {
      try {
        await sendTestTemplate(db, t.key, appUrl, to.data);
        console.log(`sent    ${t.key}`);
      } catch (err) {
        failed++;
        console.log(`FAILED  ${t.key}: ${err instanceof Error ? err.message : String(err)}`);
      }
      // Stay under the provider's per-second sending limit.
      await new Promise((r) => setTimeout(r, 600));
    }
  } finally {
    await sql.end();
  }
  console.log(`${TEMPLATES.length - failed} of ${TEMPLATES.length} sent to ${to.data}.`);
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
