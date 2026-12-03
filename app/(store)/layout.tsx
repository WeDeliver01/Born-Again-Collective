import type { ReactNode } from "react";
import { getBagCount } from "@/server/cart/cookie";
import { getStoreChrome } from "@/store/chrome";
import { StoreFooter } from "@/store/footer";
import { StoreHeader } from "@/store/header";
import { Track } from "@/store/track";

export default async function StoreLayout({ children }: { children: ReactNode }) {
  const [{ profile, collections }, bagCount] = await Promise.all([getStoreChrome(), getBagCount()]);
  const links = [
    { href: "/shop", label: "Shop all" },
    ...collections.slice(0, 4).map((c) => ({ href: `/collections/${c.slug}`, label: c.title })),
  ];
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
      >
        Skip to content
      </a>
      <Track type="visit" />
      <StoreHeader name={profile.name} links={links} bagCount={bagCount} />
      <main id="main" className="flex-1">
        {children}
      </main>
      <StoreFooter
        name={profile.name}
        tagline={profile.tagline}
        email={profile.supportEmail}
        phone={profile.supportPhone}
        shopLinks={links}
        infoLinks={[
          { href: "/account", label: "Your account" },
          { href: "/track", label: "Track an order" },
          { href: "/bulk", label: "Group and church orders" },
        ]}
      />
    </div>
  );
}
