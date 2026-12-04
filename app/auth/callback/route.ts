import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { finishSignIn, safeNext } from "@/server/customers/session";
import { logger } from "@/server/logger";

/**
 * Where sign-in links and Google send the customer back. Handles both link styles Supabase uses:
 * a PKCE `code` (same browser) and a `token_hash` (works on any device once the email template
 * uses it). Then links the customer record and merges the bag.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = safeNext(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const fail = (reason: string) => {
    const to = new URL("/account/login", url.origin);
    to.searchParams.set("error", reason);
    to.searchParams.set("next", next);
    return NextResponse.redirect(to);
  };
  if (url.searchParams.get("error")) return fail("cancelled");

  const supabase = await supabaseServer();
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
      : { error: new Error("missing code") };
  if (error) {
    logger.info({ err: error.message }, "sign-in link rejected");
    return fail("link");
  }
  try {
    await finishSignIn();
  } catch (err) {
    logger.error({ err }, "linking customer after sign-in failed");
    return fail("server");
  }
  return NextResponse.redirect(new URL(next, url.origin));
}
