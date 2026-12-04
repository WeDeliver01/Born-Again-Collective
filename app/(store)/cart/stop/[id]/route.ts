import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { stopCartReminders } from "@/server/recovery/service";

export const dynamic = "force-dynamic";

/**
 * "No more reminders" link. A GET is enough: if a mail scanner follows the link, the worst case is
 * that reminders stop, which is the safe direction.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const ok = await stopCartReminders(getDb(), id, url.searchParams.get("t"));
  return NextResponse.redirect(new URL(ok ? "/cart/stopped" : "/cart", url));
}
