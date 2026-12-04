import { clientIp } from "@/server/request-ip";
import "server-only";
import { and, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb, schema } from "@/db/client";
import { supabaseServer } from "@/lib/supabase/server";
import type { Actor } from "@/server/audit";
import { cached } from "@/server/cache";
import { type AuthClaims, STEP_UP_MAX_AGE_SECONDS, secondsSinceAuthentication } from "./claims";

export interface AdminSession {
  userId: string;
  email: string;
  role: "super_admin";
  claims: AuthClaims;
  hasMfa: boolean;
}

/**
 * The signed-in admin, or null. Verifies the JWT (getClaims checks the signature), then checks the
 * staff table on every request so revoking access takes effect immediately. If the user has
 * enrolled 2FA, a session that has not completed it does not count.
 */
export const getAdmin = cache(async (): Promise<AdminSession | null> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  const claims = data.claims as unknown as AuthClaims;

  const staff = await activeStaff(claims.sub);
  if (!staff) return null;

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const hasMfa = aal?.nextLevel === "aal2";
  if (hasMfa && aal?.currentLevel !== "aal2") return null;

  return { userId: staff.userId, email: staff.email, role: staff.role, claims, hasMfa };
});

/** The active staff row for a user. Cached: revoking access reaches every server process at once. */
function activeStaff(userId: string) {
  return cached(`staff:${userId}`, ["staff_members"], 30_000, async () => {
    const [staff] = await getDb()
      .select()
      .from(schema.staffMembers)
      .where(and(eq(schema.staffMembers.userId, userId), eq(schema.staffMembers.active, true)));
    return staff ?? null;
  });
}

export type AdminState = "admin" | "signed_out" | "needs_code" | "not_staff";

/** Why the current visitor is or is not an admin, for the sign-in page. */
export async function getAdminState(): Promise<AdminState> {
  if (await getAdmin()) return "admin";
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) return "signed_out";
  const [staff] = await getDb()
    .select({ userId: schema.staffMembers.userId })
    .from(schema.staffMembers)
    .where(and(eq(schema.staffMembers.userId, data.claims.sub), eq(schema.staffMembers.active, true)));
  return staff ? "needs_code" : "not_staff";
}

/** For admin pages and actions: the admin, or a redirect to sign in. */
export async function requireAdmin(): Promise<AdminSession> {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}

export class ReauthRequiredError extends Error {
  constructor() {
    super("Please confirm your password to continue.");
  }
}

/** For sensitive actions: throws ReauthRequiredError unless the admin signed in recently. */
export async function requireRecentAuth(): Promise<AdminSession> {
  const admin = await requireAdmin();
  if (secondsSinceAuthentication(admin.claims) > STEP_UP_MAX_AGE_SECONDS) throw new ReauthRequiredError();
  return admin;
}

/** The admin as an audit actor, with IP and user agent from the request. */
export async function actorFor(admin: AdminSession): Promise<Actor> {
  const h = await headers();
  return { id: admin.userId, email: admin.email, ip: clientIp(h), userAgent: h.get("user-agent") };
}
