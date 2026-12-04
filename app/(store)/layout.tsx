import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getBagCount } from "@/server/cart/cookie";
import { AnnouncementBar } from "@/store/announcement-bar";
import { BagProvider } from "@/store/bag-context";
import { defaultMenus, getStoreChrome, themeCss } from "@/store/chrome";
import { StoreFooter } from "@/store/footer";
import { StoreHeader } from "@/store/header";
import { Track } from "@/store/track";
import { mediaSrc } from "@/ui/media";

export async function generateMetadata(): Promise<Metadata> {
  const { favicon } = await getStoreChrome();
  return favicon ? { icons: { icon: mediaSrc(favicon, 320) } } : {};
}

export default async function StoreLayout({ children }: { children: ReactNode }) {
  const [{ profile, collections, theme, menus, announcement, logo, logoHeight, trust }, bagCount] =
    await Promise.all([getStoreChrome(), getBagCount()]);
  const builtIn = defaultMenus(collections);
  const header = menus.header ?? builtIn.header;
  const footerShop = menus.footer_shop ?? builtIn.footer_shop;
  const footerHelp = menus.footer_help ?? builtIn.footer_help;
  return (
    <BagProvider count={bagCount}>
      <div className="flex min-h-dvh flex-col">
        {/* Theme colours and shapes from Design. Values are validated hex colours and fixed sizes. */}
        <style>{themeCss(theme)}</style>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
        >
          Skip to content
        </a>
        <Track type="visit" />
        <StoreHeader
          name={profile.name}
          links={header}
          logo={
            logo
              ? {
                  src: mediaSrc(logo, 640),
                  height: logoHeight,
                  width: Math.round((logo.width / Math.max(1, logo.height)) * logoHeight),
                }
              : null
          }
          announcement={
            announcement ? (
              <AnnouncementBar
                id={announcement.id}
                text={announcement.text}
                linkLabel={announcement.linkLabel}
                linkUrl={announcement.linkUrl}
                dismissible={announcement.dismissible}
              />
            ) : null
          }
        />
        <main id="main" className="flex-1">
          {children}
        </main>
        <StoreFooter
          name={profile.name}
          tagline={profile.tagline}
          email={profile.supportEmail}
          phone={profile.supportPhone}
          shopLinks={footerShop}
          infoLinks={footerHelp}
          trust={trust}
        />
      </div>
    </BagProvider>
  );
}
