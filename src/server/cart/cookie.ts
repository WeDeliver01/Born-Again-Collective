import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";
import { getDb, schema } from "@/db/client";

export const CART_COOKIE = "bac_cart";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The cart id from the visitor's cookie. A random v4 id is unguessable, so it works as a bearer token. */
export async function readCartId(): Promise<string | null> {
  const v = (await cookies()).get(CART_COOKIE)?.value;
  return v && UUID.test(v) ? v : null;
}

export async function writeCartId(id: string) {
  (await cookies()).set(CART_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 60,
  });
}

export async function clearCartCookie() {
  (await cookies()).delete(CART_COOKIE);
}

/** Items in the bag, for the header badge. Add-on lines inside a gift box are counted with their box. */
export const getBagCount = cache(async (): Promise<number> => {
  const id = await readCartId();
  if (!id) return 0;
  const [row] = await getDb()
    .select({ n: sql<number>`coalesce(sum(${schema.cartLines.quantity}), 0)::int` })
    .from(schema.cartLines)
    .innerJoin(schema.carts, eq(schema.carts.id, schema.cartLines.cartId))
    .where(
      and(
        eq(schema.cartLines.cartId, id),
        eq(schema.carts.status, "active"),
        isNull(schema.cartLines.parentLineId),
      ),
    );
  return row?.n ?? 0;
});
