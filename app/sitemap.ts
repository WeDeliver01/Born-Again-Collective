import type { MetadataRoute } from "next";
import { getDb } from "@/db/client";
import { env } from "@/env";
import { indexingAllowed } from "@/server/seo/indexing";
import { sitemapEntries } from "@/server/seo/sitemap";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!indexingAllowed()) return [];
  const base = env().APP_URL;
  const entries = await sitemapEntries(getDb());
  return entries.map((e) => ({ url: `${base}${e.path}`, lastModified: e.updatedAt ?? undefined }));
}
