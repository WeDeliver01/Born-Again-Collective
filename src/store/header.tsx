import { Search, ShoppingBag, User } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export interface NavLink {
  href: string;
  label: string;
}

export function StoreHeader({
  name,
  links,
  bagCount,
  announcement,
  logo,
}: {
  name: string;
  links: NavLink[];
  bagCount: number;
  announcement?: ReactNode;
  logo?: { src: string; height: number; width: number } | null;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/90 backdrop-blur-xl">
      {announcement}
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 sm:px-8">
        <details className="group relative lg:hidden">
          <summary
            className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full hover:bg-mist"
            aria-label="Menu"
          >
            <span className="block h-px w-5 bg-ink shadow-[0_6px_0_var(--color-ink),0_-6px_0_var(--color-ink)]" />
          </summary>
          <nav className="absolute top-12 left-0 w-64 rounded-[var(--radius-lg)] border border-line bg-paper p-3 shadow-lg">
            {links.map((l) => (
              <Link
                key={`${l.href}${l.label}`}
                href={l.href}
                className="block rounded-[var(--radius-sm)] px-3 py-2.5 text-[15px] hover:bg-mist"
              >
                {l.label}
              </Link>
            ))}
          </nav>
        </details>
        <Link href="/" className="text-[14px] font-semibold tracking-[0.18em] whitespace-nowrap uppercase">
          {logo ? (
            // biome-ignore lint/performance/noImgElement: served pre-sized from /media
            <img
              src={logo.src}
              alt={name}
              height={logo.height}
              width={logo.width}
              style={{ height: logo.height, width: "auto" }}
            />
          ) : (
            name
          )}
        </Link>
        <nav className="hidden flex-1 items-center justify-center gap-8 lg:flex" aria-label="Main">
          {links.map((l) => (
            <Link
              key={`${l.href}${l.label}`}
              href={l.href}
              className="text-[14px] text-ink-soft transition hover:text-ink"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1 lg:ml-0">
          <Link
            href="/search"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
            aria-label="Search"
          >
            <Search size={19} strokeWidth={1.6} />
          </Link>
          <Link
            href="/account"
            className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
            aria-label="Account"
          >
            <User size={19} strokeWidth={1.6} />
          </Link>
          <Link
            href="/cart"
            className="relative flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
            aria-label={`Bag, ${bagCount} ${bagCount === 1 ? "item" : "items"}`}
          >
            <ShoppingBag size={19} strokeWidth={1.6} />
            {bagCount > 0 ? (
              <span className="absolute top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold px-1 text-[11px] font-semibold text-ink">
                {bagCount}
              </span>
            ) : null}
          </Link>
        </div>
      </div>
    </header>
  );
}
