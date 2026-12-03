/** Pure helpers over Supabase JWT claims, kept separate so they can be unit tested. */

export interface AuthClaims {
  sub: string;
  email?: string;
  aal?: "aal1" | "aal2";
  amr?: { method: string; timestamp: number }[];
}

const INTERACTIVE = new Set(["password", "otp", "totp", "oauth", "magiclink", "mfa/totp"]);

/**
 * Seconds since the user last proved who they are (typed a password, a code, or used a link).
 * A token refresh does not count. Returns Infinity when the claims carry no such proof.
 */
export function secondsSinceAuthentication(claims: AuthClaims, nowSeconds = Date.now() / 1_000): number {
  const times = (claims.amr ?? []).filter((e) => INTERACTIVE.has(e.method)).map((e) => e.timestamp);
  if (!times.length) return Number.POSITIVE_INFINITY;
  return nowSeconds - Math.max(...times);
}

/** Changing payment or courier credentials requires a sign-in within this window. */
export const STEP_UP_MAX_AGE_SECONDS = 10 * 60;
