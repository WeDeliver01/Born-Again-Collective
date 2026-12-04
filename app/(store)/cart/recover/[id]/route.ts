import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, schema } from "@/db/client";
import { writeCartId } from "@/server/cart/cookie";
import { validCartLink } from "@/server/recovery/service";

export const dynamic = "force-dynamic";

/** The link in a reminder: put that bag back in this browser and open it. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const to = new URL("/cart", url);
  if (!validCartLink(id, url.searchParams.get("t"))) return NextResponse.redirect(to);
  // Coming back counts as activity, so the next reminder does not arrive minutes later.
  const [cart] = await getDb()
    .update(schema.carts)
    .set({ lastActivityAt: new Date() })
    .where(and(eq(schema.carts.id, id), eq(schema.carts.status, "active")))
    .returning({ id: schema.carts.id });
  if (cart) await writeCartId(cart.id);
  return NextResponse.redirect(to);
}
