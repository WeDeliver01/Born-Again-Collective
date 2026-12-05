import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, schema } from "@/db/client";
import { requireAdmin } from "@/server/auth/admin";
import { isUserError } from "@/server/errors";
import { courierGuyLabelUrl } from "@/server/shipping/courier-guy";
import { pudoLabelUrl } from "@/server/shipping/pudo";

export const dynamic = "force-dynamic";

/**
 * Fetch a fresh signed label link from the courier and send the admin's browser to it. For Pudo,
 * `?kind=sticker` gives the sticker label instead of the A4 waybill.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  try {
    const db = getDb();
    const [s] = await db
      .select({ provider: schema.shipments.provider })
      .from(schema.shipments)
      .where(eq(schema.shipments.id, id));
    if (s?.provider === "pudo") {
      const kind = new URL(req.url).searchParams.get("kind") === "sticker" ? "sticker" : "waybill";
      return NextResponse.redirect(await pudoLabelUrl(db, id, kind));
    }
    return NextResponse.redirect(await courierGuyLabelUrl(db, id));
  } catch (err) {
    const message = isUserError(err) ? err.message : "The label could not be fetched.";
    return new NextResponse(message, {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}
