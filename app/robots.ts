import type { MetadataRoute } from "next";
import { env } from "@/env";
import { indexingAllowed } from "@/server/seo/indexing";

export const dynamic = "force-dynamic";

const PRIVATE = [
  "/admin",
  "/api/",
  "/account",
  "/auth/",
  "/cart",
  "/checkout",
  "/orders/",
  "/preview/",
  "/search",
];

export default function robots(): MetadataRoute.Robots {
  if (!indexingAllowed()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: PRIVATE },
    sitemap: `${env().APP_URL}/sitemap.xml`,
  };
}
