import { Search, User } from "lucide-react";
import type { ReactNode } from "react";
import { FastLink } from "@/ui/fast-link";
import { BagLink } from "./bag-context";

export interface NavLink {
  href: string;
  label: string;
}

export function StoreHeader({
  name,
  links,
  announcement,
  logo,
}: {
  name: string;
  links: NavLink[];
  announcement?: ReactNode;
  logo?: { src: string; height: number; width: number } | null;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur-xl">
      {announcement}
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:gap-6 sm:px-8">
        <details className="group relative shrink-0 lg:hidden">
          <summary
            className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full hover:bg-mist"
            aria-label="Menu"
          >
            <span className="block h-px w-5 bg-ink shadow-[0_6px_0_var(--color-ink),0_-6px_0_var(--color-ink)]" />
          </summary>
          <nav className="absolute top-12 left-0 w-64 rounded-[var(--radius-lg)] border border-line bg-paper p-3 shadow-lg">
            {links.map((l) => (
              <FastLink
                key={`${l.href}${l.label}`}
                href={l.href}
                className="block rounded-[var(--radius-sm)] px-3 py-2.5 text-[15px] hover:bg-mist"
              >
                {l.label}
              </FastLink>
            ))}
          </nav>
        </details>
        <FastLink
          href="/"
          className="min-w-0 flex-1 text-center text-[12px] leading-tight font-semibold tracking-[0.14em] uppercase sm:text-[14px] sm:tracking-[0.18em] lg:flex-none lg:text-left lg:whitespace-nowrap"
        >
          {logo ? (
            // biome-ignore lint/performance/noImgElement: served pre-sized from /media
            <img
              src={logo.src}
              alt={name}
              height={logo.height}
              width={logo.width}
              className="mx-auto lg:mx-0"
              style={{ height: logo.height, width: "auto", maxWidth: "100%", objectFit: "contain" }}
            />
          ) : (
            name
          )}
        </FastLink>
        <nav className="hidden flex-1 items-center justify-center gap-8 lg:flex" aria-label="Main">
          {links.map((l) => (
            <FastLink
              key={`${l.href}${l.label}`}
              href={l.href}
              className="text-[14px] text-ink-soft transition hover:text-ink"
            >
              {l.label}
            </FastLink>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center lg:ml-0 lg:gap-1">
          <FastLink
            href="/search"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
            aria-label="Search"
          >
            <Search size={19} strokeWidth={1.6} />
          </FastLink>
          <FastLink
            href="/account"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
            aria-label="Account"
          >
            <User size={19} strokeWidth={1.6} />
          </FastLink>
          <BagLink />
        </div>
      </div>
    </header>
  );
}
