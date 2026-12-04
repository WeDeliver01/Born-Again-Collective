import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { PageSection } from "@/content/sections";
import { getDb } from "@/db/client";
import { DEFAULT_PAGES } from "@/server/content/defaults";
import { ensureDefaultPages, publishedPageBySlug } from "@/server/content/pages";
import { Sections } from "@/store/sections/render";

const load = cache(async (slug: string) => {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const db = getDb();
  let page = await publishedPageBySlug(db, slug);
  // Policy pages are linked from checkout; create the starter versions if this store has none yet.
  if (!page && DEFAULT_PAGES.some((p) => p.slug === slug)) {
    await ensureDefaultPages(db);
    page = await publishedPageBySlug(db, slug);
  }
  return page;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = await load((await params).slug);
  if (!page) return {};
  return { title: page.seoTitle || page.title, description: page.seoDescription || undefined };
}

export default async function ContentPage({ params }: { params: Promise<{ slug: string }> }) {
  const page = await load((await params).slug);
  if (!page?.published) notFound();
  if (page.kind === "home") redirect("/");
  return (
    <div className={page.kind === "policy" ? "pb-8" : undefined}>
      <Sections sections={page.published as PageSection[]} />
    </div>
  );
}
