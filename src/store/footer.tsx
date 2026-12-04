import { cn } from "@/ui/cn";
import { FastLink } from "@/ui/fast-link";
import type { NavLink } from "./header";
import { TRUST_ICON_COMPONENTS, type TrustPoint } from "./trust";

const heading = "text-[12px] font-medium tracking-[0.14em] text-muted uppercase";

function Links({ links, className }: { links: NavLink[]; className?: string }) {
  return (
    <ul className={cn("mt-4 gap-x-6 text-[14px]", className)}>
      {links.map((l) => (
        <li key={`${l.href}${l.label}`} className="mb-2.5 break-inside-avoid">
          <FastLink href={l.href} className="hover:underline">
            {l.label}
          </FastLink>
        </li>
      ))}
    </ul>
  );
}

export function StoreFooter({
  name,
  tagline,
  email,
  phone,
  shopLinks,
  infoLinks,
  trust,
}: {
  name: string;
  tagline: string;
  email: string;
  phone: string;
  shopLinks: NavLink[];
  infoLinks: NavLink[];
  /** From the home page's Trust bar section in Design. */
  trust: TrustPoint[];
}) {
  return (
    <footer className="mt-16 border-t border-line bg-mist">
      {trust.length ? (
        <div className="border-b border-line">
          <ul
            className={cn(
              "mx-auto grid max-w-7xl grid-cols-1 gap-5 px-5 py-7 sm:px-8",
              trust.length === 2 && "sm:grid-cols-2",
              trust.length === 3 && "sm:grid-cols-3",
              trust.length >= 4 && "sm:grid-cols-2 lg:grid-cols-4",
            )}
          >
            {trust.map((t) => {
              const Icon = TRUST_ICON_COMPONENTS[t.icon] ?? TRUST_ICON_COMPONENTS.truck;
              return (
                <li key={t.title} className="flex gap-3">
                  <Icon size={20} strokeWidth={1.5} className="mt-0.5 shrink-0 text-gold-deep" aria-hidden />
                  <div>
                    <p className="text-[14px] font-medium">{t.title}</p>
                    {t.text ? <p className="mt-0.5 text-[13px] text-muted">{t.text}</p> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-x-8 gap-y-8 px-5 py-10 sm:grid-cols-2 sm:px-8 lg:grid-cols-12 lg:py-12">
        <div className="sm:col-span-2 lg:col-span-4">
          <p className="text-[14px] font-semibold tracking-[0.18em] uppercase">{name}</p>
          {tagline ? (
            <p className="mt-3 max-w-sm font-display text-xl text-ink-soft italic">{tagline}</p>
          ) : null}
          <div className="mt-5 h-px w-16 bg-gold" aria-hidden />
          {email || phone ? (
            <ul className="mt-5 space-y-1.5 text-[14px]">
              {email ? (
                <li>
                  <a href={`mailto:${email}`} className="break-all hover:underline">
                    {email}
                  </a>
                </li>
              ) : null}
              {phone ? (
                <li>
                  <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="text-ink-soft hover:underline">
                    {phone}
                  </a>
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
        <nav aria-label="Shop" className="lg:col-span-3 lg:col-start-6">
          <p className={heading}>Shop</p>
          <Links links={shopLinks} className="columns-2 sm:columns-1" />
        </nav>
        <nav aria-label="Help" className="lg:col-span-4 lg:col-start-9">
          <p className={heading}>Help</p>
          <Links links={infoLinks} className="columns-2" />
        </nav>
      </div>

      <div className="border-t border-line">
        <p className="mx-auto max-w-7xl px-5 py-5 text-[12px] text-muted sm:px-8">
          © {new Date().getFullYear()} {name}
        </p>
      </div>
    </footer>
  );
}
