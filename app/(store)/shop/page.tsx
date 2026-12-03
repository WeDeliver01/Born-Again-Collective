import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { listProducts } from "@/server/catalog/queries";
import { FilterBar, parseSort, sizesFrom } from "@/store/filters";
import { ProductGrid } from "@/store/product-card";
import { EmptyState } from "@/ui/surface";

export const metadata: Metadata = {
  title: "Shop",
  description: "Christian apparel, baptism shirts and gift boxes.",
};

type Search = Promise<{ sort?: string; size?: string }>;

export default async function Shop({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const db = getDb();
  const all = await listProducts(db, { sort: parseSort(params.sort) });
  const shown = params.size
    ? await listProducts(db, { sort: parseSort(params.sort), size: params.size })
    : all;
  return (
    <div className="mx-auto max-w-7xl px-5 pt-16 sm:px-8">
      <h1 className="mb-10 font-display text-4xl font-medium sm:text-5xl">Shop all</h1>
      <FilterBar base="/shop" params={params} sizes={sizesFrom(all)} count={shown.length} />
      {shown.length ? (
        <ProductGrid products={shown} />
      ) : (
        <EmptyState title="Nothing here yet">Try another size, or check back soon.</EmptyState>
      )}
    </div>
  );
}
