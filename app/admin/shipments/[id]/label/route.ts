import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/server/auth/admin";
import { isUserError } from "@/server/errors";
import { courierGuyLabelUrl } from "@/server/shipping/courier-guy";

export const dynamic = "force-dynamic";

/** Fetch a fresh signed label link from ShipLogic and send the admin's browser to it. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  try {
    return NextResponse.redirect(await courierGuyLabelUrl(getDb(), id));
  } catch (err) {
    const message = isUserError(err) ? err.message : "The label could not be fetched.";
    return new NextResponse(message, {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}
