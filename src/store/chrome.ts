import "server-only";
import { inArray } from "drizzle-orm";
import { cache } from "react";
import { type PageSection, SECTIONS } from "@/content/sections";
import { getDb, schema } from "@/db/client";
import { cached } from "@/server/cache";
import { listCollections } from "@/server/catalog/queries";
import { publishedHome } from "@/server/content/pages";
import { currentAnnouncement, getMenus } from "@/server/content/site";
import { getSetting } from "@/server/settings/service";
import { HEX } from "@/ui/contrast";
import type { TrustPoint } from "./trust";

/** Data every storefront page needs: store details, navigation, theme. Cached per request. */
export const getStoreChrome = cache(() =>
  cached(
    "store:chrome",
    ["settings", "collections", "collection_products", "media", "navigation_menus", "announcements", "pages"],
    // Short, because announcements start and end on a schedule.
    30_000,
    loadChrome,
  ),
);

async function loadChrome() {
  const db = getDb();
  const [profile, collections, theme, brand, menus, announcement, home] = await Promise.all([
    getSetting(db, "store.profile"),
    listCollections(db),
    getSetting(db, "design.theme"),
    getSetting(db, "design.brand"),
    getMenus(db),
    currentAnnouncement(db),
    publishedHome(db),
  ]);
  // The footer's trust points come from the home page's Trust bar section, edited in Design.
  // Before the home page is built in Design, the section's defaults are shown.
  const trustSection = home?.published
    ? (home.published as PageSection[]).find((x) => x.type === "trust_bar" && !x.hidden)
    : undefined;
  const trust: TrustPoint[] = home?.published
    ? trustSection
      ? ((trustSection.settings as { items?: TrustPoint[] }).items ?? [])
      : []
    : SECTIONS.trust_bar.defaults.items;
  const ids = [brand.logoMediaId, brand.faviconMediaId].filter(Boolean);
  const media = ids.length ? await db.select().from(schema.media).where(inArray(schema.media.id, ids)) : [];
  const pick = (id: string) => (id ? (media.find((m) => m.id === id) ?? null) : null);
  return {
    profile,
    collections,
    theme,
    menus,
    announcement,
    logo: pick(brand.logoMediaId),
    logoHeight: brand.logoHeight,
    favicon: pick(brand.faviconMediaId),
    trust,
  };
}

/** The links used until the owner saves a menu in Design, Menus. */
export function defaultMenus(collections: { slug: string; title: string }[]) {
  const collectionLinks = collections
    .slice(0, 4)
    .map((c) => ({ href: `/collections/${c.slug}`, label: c.title }));
  return {
    header: [{ href: "/shop", label: "Shop all" }, ...collectionLinks],
    footer_shop: [{ href: "/shop", label: "Shop all" }, ...collectionLinks],
    footer_help: [
      { href: "/account", label: "Your account" },
      { href: "/track", label: "Track an order" },
      { href: "/bulk", label: "Group and church orders" },
      { href: "/faq", label: "Questions" },
      { href: "/pages/shipping", label: "Shipping" },
      { href: "/pages/returns", label: "Returns" },
      { href: "/pages/privacy", label: "Privacy" },
      { href: "/pages/terms", label: "Terms" },
    ],
  };
}

const CORNERS = {
  sharp: ["2px", "4px", "6px", "8px"],
  soft: ["6px", "10px", "16px", "24px"],
  round: ["10px", "16px", "24px", "32px"],
} as const;
const BUTTONS = { pill: "9999px", rounded: "10px", square: "2px" } as const;

/** CSS variables for the saved theme. Only validated hex colours and fixed values reach the page. */
export function themeCss(t: Awaited<ReturnType<typeof getStoreChrome>>["theme"]): string {
  const safe = (v: string, fallback: string) => (HEX.test(v) ? v : fallback);
  const [sm, md, lg, xl] = CORNERS[t.corners] ?? CORNERS.soft;
  return `:root{--color-gold:${safe(t.gold, "#b8975a")};--color-gold-deep:${safe(t.goldDeep, "#8c6d32")};--color-ink:${safe(t.ink, "#111111")};--radius-sm:${sm};--radius-md:${md};--radius-lg:${lg};--radius-xl:${xl};--radius-button:${BUTTONS[t.buttons] ?? BUTTONS.pill};${t.headingFont === "sans" ? "--font-display:var(--font-sans);" : ""}}`;
}
