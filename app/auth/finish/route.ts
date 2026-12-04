import { type NextRequest, NextResponse } from "next/server";
import { finishSignIn, safeNext } from "@/server/customers/session";
import { logger } from "@/server/logger";

/** Link a signed-in user to their customer record, then carry on. Account pages send people here. */
export async function GET(request: NextRequest) {
  const next = safeNext(request.nextUrl.searchParams.get("next"));
  try {
    const id = await finishSignIn();
    if (id) return NextResponse.redirect(new URL(next, request.nextUrl.origin));
  } catch (err) {
    logger.error({ err }, "finishing sign-in failed");
  }
  const to = new URL("/account/login", request.nextUrl.origin);
  to.searchParams.set("next", next);
  to.searchParams.set("error", "server");
  return NextResponse.redirect(to);
}
