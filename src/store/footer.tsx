import { FastLink } from "@/ui/fast-link";
import type { NavLink } from "./header";

export function StoreFooter({
  name,
  tagline,
  email,
  phone,
  shopLinks,
  infoLinks,
}: {
  name: string;
  tagline: string;
  email: string;
  phone: string;
  shopLinks: NavLink[];
  infoLinks: NavLink[];
}) {
  return (
    <footer className="mt-32 border-t border-line bg-mist">
      <div className="mx-auto grid grid-cols-1 max-w-7xl gap-10 px-5 py-16 sm:grid-cols-2 sm:px-8 lg:grid-cols-4">
        <div className="lg:col-span-2">
          <p className="text-[14px] font-semibold tracking-[0.18em] uppercase">{name}</p>
          {tagline ? (
            <p className="mt-4 max-w-sm font-display text-xl text-ink-soft italic">{tagline}</p>
          ) : null}
          <div className="mt-6 h-px w-16 bg-gold" aria-hidden />
        </div>
        <nav aria-label="Shop">
          <p className="text-[12px] font-medium tracking-[0.14em] text-muted uppercase">Shop</p>
          <ul className="mt-4 space-y-2.5 text-[14px]">
            {shopLinks.map((l) => (
              <li key={`${l.href}${l.label}`}>
                <FastLink href={l.href} className="hover:underline">
                  {l.label}
                </FastLink>
              </li>
            ))}
          </ul>
        </nav>
        <nav aria-label="Help">
          <p className="text-[12px] font-medium tracking-[0.14em] text-muted uppercase">Help</p>
          <ul className="mt-4 space-y-2.5 text-[14px]">
            {infoLinks.map((l) => (
              <li key={`${l.href}${l.label}`}>
                <FastLink href={l.href} className="hover:underline">
                  {l.label}
                </FastLink>
              </li>
            ))}
            {email ? (
              <li>
                <a href={`mailto:${email}`} className="hover:underline">
                  {email}
                </a>
              </li>
            ) : null}
            {phone ? <li className="text-ink-soft">{phone}</li> : null}
          </ul>
        </nav>
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-[12px] text-muted sm:px-8">
          <span>
            © {new Date().getFullYear()} {name}
          </span>
          <span>Secure payments by Yoco, BobPay and EFT</span>
        </div>
      </div>
    </footer>
  );
}
