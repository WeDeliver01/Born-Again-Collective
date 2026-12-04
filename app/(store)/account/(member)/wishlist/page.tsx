import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { listProducts } from "@/server/catalog/queries";
import { requireCustomer } from "@/server/customers/session";
import { WishlistButton } from "@/store/account/wishlist-button";
import { ProductCard } from "@/store/product-card";

export const metadata: Metadata = { title: "Wishlist", robots: { index: false } };

export default async function Wishlist() {
  const c = await requireCustomer("/account/wishlist");
  const db = getDb();
  const saved = await db
    .select({ productId: schema.wishlistItems.productId })
    .from(schema.wishlistItems)
    .where(eq(schema.wishlistItems.customerId, c.id))
    .orderBy(desc(schema.wishlistItems.createdAt));
  const cards = saved.length
    ? await listProducts(db, { productIds: saved.map((s) => s.productId), limit: 100 })
    : [];
  const ordered = saved.map((s) => cards.find((p) => p.id === s.productId)).filter((p) => p !== undefined);
  if (!ordered.length) {
    return (
      <div className="rounded-[var(--radius-lg)] bg-mist px-8 py-14 text-center">
        <p className="font-display text-2xl">Nothing saved yet</p>
        <p className="mt-2 text-[15px] text-ink-soft">Tap Save on any product to keep it here for later.</p>
        <Link
          href="/shop"
          className="mt-6 inline-flex h-11 items-center rounded-full bg-ink px-6 text-[14px] font-medium text-paper"
        >
          Shop the collection
        </Link>
      </div>
    );
  }
  return (
    <ul className="grid grid-cols-2 gap-x-5 gap-y-10 sm:grid-cols-3 lg:grid-cols-4">
      {ordered.map((p) => (
        <li key={p.id} className="space-y-3">
          <ProductCard p={p} />
          <WishlistButton productId={p.id} saved backTo="/account/wishlist" compact />
        </li>
      ))}
    </ul>
  );
}
