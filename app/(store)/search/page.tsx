import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { listProducts } from "@/server/catalog/queries";
import { ProductGrid } from "@/store/product-card";
import { buttonClass } from "@/ui/button";
import { Input } from "@/ui/form";

export const metadata: Metadata = { title: "Search", robots: { index: false } };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = ((await searchParams).q ?? "").trim().slice(0, 80);
  const results = q ? await listProducts(getDb(), { q, limit: 60 }) : [];
  return (
    <div className="mx-auto max-w-7xl px-5 pt-16 sm:px-8">
      <h1 className="font-display text-4xl font-medium sm:text-5xl">Search</h1>
      <form className="mt-8 mb-12 flex max-w-xl gap-3" action="/search">
        <Input
          name="q"
          type="search"
          defaultValue={q}
          placeholder="Shirts, baptism, gift box"
          aria-label="Search the store"
          autoFocus
        />
        <button type="submit" className={buttonClass()}>
          Search
        </button>
      </form>
      {q ? (
        results.length ? (
          <>
            <p className="mb-8 text-[14px] text-muted">
              {results.length} {results.length === 1 ? "result" : "results"} for “{q}”
            </p>
            <ProductGrid products={results} />
          </>
        ) : (
          <p className="text-muted">Nothing matched “{q}”. Try a shorter word.</p>
        )
      ) : null}
    </div>
  );
}
