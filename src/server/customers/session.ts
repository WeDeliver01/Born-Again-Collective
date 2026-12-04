import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb, schema } from "@/db/client";
import { supabaseServer } from "@/lib/supabase/server";
import { readCartId, writeCartId } from "@/server/cart/cookie";
import { linkCustomerToUser, mergeCartOnSignIn } from "./service";

export interface SignedInUser {
  userId: string;
  email: string;
  name?: string;
}

/** The signed-in Supabase user, checked against its signature. Null for guests. */
export const getSignedInUser = cache(async (): Promise<SignedInUser | null> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims as
    | { sub?: string; email?: string; user_metadata?: { full_name?: string; name?: string } }
    | undefined;
  if (error || !claims?.sub || !claims.email) return null;
  return {
    userId: claims.sub,
    email: claims.email.toLowerCase(),
    name: claims.user_metadata?.full_name ?? claims.user_metadata?.name,
  };
});

export type Customer = typeof schema.customers.$inferSelect;

/** The customer record of the signed-in user, or null. */
export const getCustomer = cache(async (): Promise<Customer | null> => {
  const user = await getSignedInUser();
  if (!user) return null;
  const [c] = await getDb()
    .select()
    .from(schema.customers)
    .where(and(eq(schema.customers.userId, user.userId), isNull(schema.customers.erasedAt)));
  return c ?? null;
});

/** Only paths on this site, so a sign-in link cannot be used to send someone elsewhere. */
export function safeNext(next: string | null | undefined, fallback = "/account"): string {
  if (!next?.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}

/** For account pages: the customer, or a trip to the sign-in page that comes back here. */
export async function requireCustomer(path = "/account"): Promise<Customer> {
  const c = await getCustomer();
  if (c) return c;
  // Signed in but not linked yet: the finish route links the record (it can set cookies) and
  // comes back here.
  if (await getSignedInUser()) redirect(`/auth/finish?next=${encodeURIComponent(path)}`);
  redirect(`/account/login?next=${encodeURIComponent(path)}`);
}

/**
 * Run after every successful sign-in: link the customer record (bringing guest orders along) and
 * merge the bag. Safe to call more than once.
 */
export async function finishSignIn(): Promise<string | null> {
  const user = await getSignedInUser();
  if (!user) return null;
  const [first, ...rest] = (user.name ?? "").trim().split(/\s+/);
  const cookieCart = await readCartId();
  const { customerId, cartId } = await getDb().transaction(async (tx) => {
    const customerId = await linkCustomerToUser(tx, {
      id: user.userId,
      email: user.email,
      firstName: first ?? "",
      lastName: rest.join(" "),
    });
    const cartId = await mergeCartOnSignIn(tx, customerId, cookieCart);
    return { customerId, cartId };
  });
  if (cartId && cartId !== cookieCart) await writeCartId(cartId);
  return customerId;
}
