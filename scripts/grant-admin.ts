import { sql as dsql } from "drizzle-orm";
import { createDb, schema } from "@/db/client";
import { audit } from "@/server/audit";

/**
 * Make an existing Supabase Auth user a super admin.
 *
 * 1. Supabase dashboard > Authentication > Users > Add user (email + password, auto-confirm).
 * 2. On the server: `docker compose run --rm migrate node dist/grant-admin.mjs you@example.com`
 *
 * Use `--revoke` after the email to remove access.
 */
async function main() {
  const [email, flag] = process.argv.slice(2);
  if (!email) throw new Error("Usage: grant-admin <email> [--revoke]");
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const { db, sql } = createDb(url, 1);
  try {
    const rows = await db.execute<{ id: string; email: string }>(
      dsql`SELECT id, email FROM auth.users WHERE lower(email) = lower(${email}) LIMIT 1`,
    );
    const user = rows[0];
    if (!user)
      throw new Error(`No Supabase Auth user with email ${email}. Create it in the dashboard first.`);
    const actor = { id: null, email: "cli:grant-admin" };
    if (flag === "--revoke") {
      await db.transaction(async (tx) => {
        await tx.execute(dsql`UPDATE staff_members SET active = false WHERE user_id = ${user.id}`);
        await audit(tx, actor, { action: "staff.revoked", entityType: "staff_member", entityId: user.id });
      });
      console.log(`Revoked admin access for ${user.email}.`);
      return;
    }
    await db.transaction(async (tx) => {
      await tx
        .insert(schema.staffMembers)
        .values({ userId: user.id, email: user.email, role: "super_admin", active: true })
        .onConflictDoUpdate({ target: schema.staffMembers.userId, set: { active: true, email: user.email } });
      await audit(tx, actor, {
        action: "staff.granted",
        entityType: "staff_member",
        entityId: user.id,
        after: { email: user.email, role: "super_admin" },
      });
    });
    console.log(`${user.email} is now a super admin.`);
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
