import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { collectionFilter, getCollectionBySlug, listProducts } from "@/server/catalog/queries";
import { FilterBar, parseSort, sizesFrom } from "@/store/filters";
import { ProductGrid } from "@/store/product-card";
import { mediaSrc } from "@/ui/media";
import { EmptyState } from "@/ui/surface";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ sort?: string; size?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = await getCollectionBySlug(getDb(), (await params).slug);
  if (!c) return {};
  return {
    title: c.seoTitle || c.title,
    description: c.seoDescription || c.description.slice(0, 160) || undefined,
    openGraph: c.image ? { images: [mediaSrc(c.image, 1280)] } : undefined,
  };
}

export default async function CollectionPage({ params, searchParams }: Props) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const db = getDb();
  const c = await getCollectionBySlug(db, slug);
  if (!c) notFound();
  const base = await collectionFilter(db, c);
  const sort = sp.sort ? parseSort(sp.sort) : c.kind === "manual" ? undefined : "featured";
  const all = await listProducts(db, { ...base, sort });
  const shown = sp.size ? await listProducts(db, { ...base, sort, size: sp.size }) : all;
  return (
    <div className="mx-auto max-w-7xl px-5 pt-16 sm:px-8">
      <header className="mb-10 max-w-2xl">
        <h1 className="font-display text-4xl font-medium sm:text-5xl">{c.title}</h1>
        {c.description ? (
          <p className="mt-4 text-[16px] whitespace-pre-line text-muted">{c.description}</p>
        ) : null}
      </header>
      <FilterBar base={`/collections/${c.slug}`} params={sp} sizes={sizesFrom(all)} count={shown.length} />
      {shown.length ? (
        <ProductGrid products={shown} />
      ) : (
        <EmptyState title="Nothing here yet">Check back soon.</EmptyState>
      )}
    </div>
  );
}
