import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { Cross, Heart, Mail, MessageCircle, Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  type PageSection,
  SECTIONS,
  type SectionSettings,
  type SectionType,
  sectionMediaIds,
} from "@/content/sections";
import { getDb, schema } from "@/db/client";
import { cached } from "@/server/cache";
import { collectionFilter, listCollections, listProducts } from "@/server/catalog/queries";
import { groupFaqs, listFaqs } from "@/server/content/site";
import { getSetting } from "@/server/settings/service";
import { ProductCard, ProductGrid } from "@/store/product-card";
import { Stars } from "@/store/reviews-section";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { type MediaRef, mediaSrc, mediaSrcSet } from "@/ui/media";
import { RichText } from "@/ui/rich-text";

type Media = Map<string, MediaRef>;
type Props<T extends SectionType> = { s: SectionSettings<T>; media: Media; first: boolean };

const TONE: Record<string, string> = {
  light: "bg-paper text-ink",
  mist: "bg-mist text-ink",
  ink: "bg-ink text-paper",
  gold: "bg-gold-tint text-ink",
};
const wrap = "mx-auto max-w-7xl px-5 sm:px-8";

function Img({
  m,
  sizes,
  className,
  priority,
}: {
  m: MediaRef;
  sizes: string;
  className?: string;
  priority?: boolean;
}) {
  return (
    // biome-ignore lint/performance/noImgElement: served pre-sized from /media
    <img
      src={mediaSrc(m, 1280)}
      srcSet={mediaSrcSet(m)}
      sizes={sizes}
      alt={m.alt ?? ""}
      width={m.width}
      height={m.height}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      className={className}
    />
  );
}

function Btn({
  href,
  label,
  variant = "primary",
}: {
  href: string;
  label: string;
  variant?: "primary" | "secondary" | "gold";
}) {
  if (!href || !label) return null;
  return href.startsWith("https://") ? (
    <a href={href} className={buttonClass(variant, "lg")} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  ) : (
    <Link href={href} className={buttonClass(variant, "lg")}>
      {label}
    </Link>
  );
}

function Heading({
  children,
  as = "h2",
  className,
}: {
  children: ReactNode;
  as?: "h1" | "h2";
  className?: string;
}) {
  const Tag = as;
  return <Tag className={cn("font-display text-3xl font-medium sm:text-4xl", className)}>{children}</Tag>;
}

function Hero({ s, media, first }: Props<"hero">) {
  const img = s.imageId ? media.get(s.imageId) : undefined;
  const H = first ? "h1" : "h2";
  const left = s.align === "left";
  const content = (
    <div className={cn("flex flex-col", left ? "items-start text-left" : "items-center text-center")}>
      {s.eyebrow ? (
        <p
          className={cn(
            "text-[12px] font-medium tracking-[0.24em] uppercase",
            img ? "text-gold" : "text-gold-deep",
          )}
        >
          {s.eyebrow}
        </p>
      ) : null}
      <H className="mt-6 font-display text-5xl leading-[1.02] font-medium tracking-[-0.01em] sm:text-7xl lg:text-8xl">
        {s.heading}
        {s.headingSecond ? (
          <>
            <br />
            <span className="italic">{s.headingSecond}</span>
          </>
        ) : null}
      </H>
      {s.body ? (
        <p className={cn("mt-8 max-w-xl text-lg", img ? "text-paper/85" : "text-muted")}>{s.body}</p>
      ) : null}
      <div className={cn("mt-10 flex flex-wrap gap-3", left ? "" : "justify-center")}>
        <Btn href={s.primaryHref} label={s.primaryLabel} variant={img ? "gold" : "primary"} />
        <Btn href={s.secondaryHref} label={s.secondaryLabel} variant="secondary" />
      </div>
    </div>
  );
  if (!img) return <section className={cn(wrap, "pt-24 pb-20 sm:pt-32")}>{content}</section>;
  return (
    <section className="relative isolate flex min-h-[78vh] items-end overflow-hidden bg-ink text-paper">
      <Img
        m={img}
        sizes="100vw"
        priority={first}
        className="absolute inset-0 -z-10 h-full w-full object-cover opacity-70"
      />
      <div className="absolute inset-0 -z-10 bg-ink/40" aria-hidden />
      <div className={cn(wrap, "w-full pt-32 pb-20")}>{content}</div>
    </section>
  );
}

async function Products({ s }: Props<"product_grid">) {
  const db = getDb();
  let filter = {};
  if (s.source === "collection" && s.collectionId) {
    const collectionId = s.collectionId;
    const c = await cached(`sections:collection:${collectionId}`, ["collections"], 60_000, async () => {
      const [row] = await db.select().from(schema.collections).where(eq(schema.collections.id, collectionId));
      return row ?? null;
    });
    if (!c) return null;
    filter = await collectionFilter(db, c);
  }
  const products = await listProducts(db, {
    ...filter,
    sort: s.source === "newest" ? "newest" : "featured",
    limit: s.limit,
  });
  if (!products.length) return null;
  return (
    <section className={wrap}>
      <div className="mb-8 flex items-end justify-between gap-4">
        {s.heading ? <Heading>{s.heading}</Heading> : <span />}
        {s.viewAllHref ? (
          <Link href={s.viewAllHref} className="text-[14px] text-ink-soft hover:text-ink">
            View all
          </Link>
        ) : null}
      </div>
      {s.layout === "row" ? (
        <div className="-mx-5 flex snap-x snap-mandatory gap-5 overflow-x-auto px-5 pb-4 sm:-mx-8 sm:px-8">
          {products.map((p) => (
            <div key={p.id} className="w-[46%] shrink-0 snap-start sm:w-[30%] lg:w-[23%]">
              <ProductCard p={p} />
            </div>
          ))}
        </div>
      ) : (
        <ProductGrid products={products} />
      )}
    </section>
  );
}

async function Collections({ s }: Props<"collection_grid">) {
  const collections = (await listCollections(getDb())).slice(0, s.limit);
  if (!collections.length) return null;
  return (
    <section className={wrap}>
      {s.heading ? <Heading className="mb-8">{s.heading}</Heading> : null}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {collections.map((c) => (
          <Link
            key={c.id}
            href={`/collections/${c.slug}`}
            className="group relative block aspect-[4/3] overflow-hidden rounded-[var(--radius-lg)] bg-ink"
          >
            {c.image ? (
              <Img
                m={c.image}
                sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                className="h-full w-full object-cover opacity-80 transition duration-700 group-hover:scale-[1.03]"
              />
            ) : null}
            <div className="absolute inset-0 flex flex-col justify-end bg-ink/35 p-6">
              <span className="font-display text-2xl text-paper">{c.title}</span>
              <span className="mt-1 text-[13px] text-gold">Shop now</span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Split({ s, media }: Props<"split">) {
  const img = s.imageId ? media.get(s.imageId) : undefined;
  const dark = s.tone === "ink";
  return (
    <section className={cn(TONE[s.tone], s.tone !== "light" && "py-20")}>
      <div className={cn(wrap, "grid items-center gap-10 lg:grid-cols-2 lg:gap-20")}>
        {img ? (
          <div
            className={cn(
              "overflow-hidden rounded-[var(--radius-xl)]",
              s.imageSide === "right" && "lg:order-2",
            )}
          >
            <Img
              m={img}
              sizes="(min-width: 1024px) 50vw, 100vw"
              className="aspect-[4/5] h-full w-full object-cover"
            />
          </div>
        ) : null}
        <div className={cn(!img && "lg:col-span-2 lg:mx-auto lg:max-w-2xl lg:text-center")}>
          {s.heading ? <Heading className="mb-6">{s.heading}</Heading> : null}
          <RichText
            text={s.body}
            className={dark ? "text-paper/80 [&_a]:text-gold [&_h2]:text-paper [&_h3]:text-paper" : undefined}
          />
          {s.buttonLabel ? (
            <div className="mt-8">
              <Btn href={s.buttonHref} label={s.buttonLabel} variant={dark ? "gold" : "primary"} />
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function Verse({ s }: Props<"verse">) {
  return (
    <section className={cn(TONE[s.tone], "py-24 sm:py-32")}>
      <figure className="mx-auto max-w-4xl px-5 text-center sm:px-8">
        <div
          className={cn("mx-auto mb-10 h-px w-16", s.tone === "ink" ? "bg-gold" : "bg-gold-deep")}
          aria-hidden
        />
        <blockquote className="font-display text-3xl leading-snug font-medium italic sm:text-5xl">
          {s.text}
        </blockquote>
        {s.reference ? (
          <figcaption
            className={cn(
              "mt-8 text-[13px] font-medium tracking-[0.2em] uppercase",
              s.tone === "ink" ? "text-gold" : "text-gold-deep",
            )}
          >
            {s.reference}
          </figcaption>
        ) : null}
      </figure>
    </section>
  );
}

/** The link the section shipped with before it found the live shirts itself. */
const LEGACY_BAPTISM_HREF = "/collections/baptism";

/**
 * Where "Personalise a baptism shirt" goes. A link set in Design wins. Otherwise it follows what
 * is live: the shirt itself when there is one, the baptism collection (or a search) when there
 * are several. Null when nothing is on sale.
 */
async function baptismLink(set: string, live: { slug: string }[]): Promise<string | null> {
  const custom = set.trim();
  if (custom && custom !== LEGACY_BAPTISM_HREF) return custom;
  if (!live.length) return null;
  if (live.length === 1) return `/products/${live[0]!.slug}`;
  const collection = (await listCollections(getDb())).find((c) => c.slug === "baptism");
  return collection ? LEGACY_BAPTISM_HREF : "/search?q=baptism";
}

async function BaptismCta({ s, media }: Props<"baptism_cta">) {
  const live = await listProducts(getDb(), { kinds: ["baptism"], limit: 12 });
  const href = await baptismLink(s.buttonHref, live);
  // Nothing to sell and nowhere chosen to send people: leave the section out.
  if (!href) return null;
  // A photo chosen in Design wins and fills the panel; otherwise the live shirt's own product
  // photo, shown whole on white so none of the shirt is cut off.
  const chosen = s.imageId ? media.get(s.imageId) : undefined;
  const img = chosen ?? live.find((p) => p.image)?.image ?? undefined;
  const whole = !chosen;
  return (
    <section className={wrap}>
      <div className="grid grid-cols-1 overflow-hidden rounded-[var(--radius-xl)] bg-ink text-paper lg:grid-cols-2">
        <div className="flex flex-col justify-center p-10 sm:p-14">
          <p className="text-[12px] font-medium tracking-[0.24em] text-gold uppercase">Personalised</p>
          <h2 className="mt-4 font-display text-4xl font-medium sm:text-5xl">{s.heading}</h2>
          {s.body ? <p className="mt-6 max-w-md text-[16px] text-paper/80">{s.body}</p> : null}
          <div className="mt-8">
            <Btn href={href} label={s.buttonLabel} variant="gold" />
          </div>
        </div>
        {img ? (
          <Link
            href={href}
            tabIndex={-1}
            aria-hidden="true"
            className={cn(
              "relative block aspect-[4/3] overflow-hidden lg:aspect-auto lg:min-h-[26rem]",
              whole && "bg-paper",
            )}
          >
            <Img
              m={img}
              sizes="(min-width: 1024px) 50vw, 100vw"
              className={cn(
                "absolute inset-0 h-full w-full",
                whole ? "object-contain p-4 sm:p-6" : "object-cover",
              )}
            />
          </Link>
        ) : (
          <div className="hidden items-center justify-center border-l border-paper/10 lg:flex" aria-hidden>
            <Cross size={120} strokeWidth={0.6} className="text-gold" />
          </div>
        )}
      </div>
    </section>
  );
}

async function GiftBoxes({ s }: Props<"gift_boxes">) {
  const products = await listProducts(getDb(), { kinds: ["gift_box"], limit: s.limit });
  if (!products.length) return null;
  return (
    <section className={wrap}>
      <div className="mb-10 max-w-2xl">
        <Heading>{s.heading}</Heading>
        {s.body ? <p className="mt-4 text-[16px] text-muted">{s.body}</p> : null}
      </div>
      <ProductGrid products={products} />
    </section>
  );
}

async function Testimonials({ s }: Props<"testimonials">) {
  let items = s.source === "manual" ? s.items.map((i) => ({ ...i, rating: 0 })) : [];
  if (s.source === "reviews") {
    const limit = s.limit;
    const rows = await cached(`sections:testimonials:${limit}`, ["reviews", "products"], 60_000, () =>
      getDb()
        .select({ r: schema.reviews, product: schema.products.title })
        .from(schema.reviews)
        .innerJoin(schema.products, eq(schema.products.id, schema.reviews.productId))
        .where(and(eq(schema.reviews.status, "approved"), gte(schema.reviews.rating, 4)))
        .orderBy(desc(schema.reviews.createdAt))
        .limit(limit),
    );
    items = rows.map(({ r, product }) => ({
      quote: r.body,
      name: r.name,
      detail: product,
      rating: r.rating,
    }));
  }
  if (!items.length) return null;
  return (
    <section className={wrap}>
      {s.heading ? <Heading className="mb-10 text-center">{s.heading}</Heading> : null}
      <div
        className={cn(
          "mx-auto grid gap-5",
          items.length === 1
            ? "max-w-xl"
            : items.length === 2
              ? "max-w-4xl md:grid-cols-2"
              : "md:grid-cols-3",
        )}
      >
        {items.map((t, i) => (
          <figure key={i} className="flex flex-col rounded-[var(--radius-lg)] border border-line p-7">
            {t.rating ? <Stars value={t.rating} /> : null}
            <blockquote className="mt-4 flex-1 text-[16px] leading-relaxed text-ink-soft">
              {t.quote.length > 320 ? `${t.quote.slice(0, 317)}...` : t.quote}
            </blockquote>
            <figcaption className="mt-6 text-[14px]">
              <span className="font-medium">{t.name}</span>
              {t.detail ? <span className="text-muted"> · {t.detail}</span> : null}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

/** The trust bar is shown along the top of the footer on every page (src/store/footer.tsx). */
function TrustBar(_: Props<"trust_bar">) {
  return null;
}

function Text({ s, first }: Props<"rich_text">) {
  return (
    <section
      className={cn(
        "mx-auto px-5 sm:px-8",
        s.width === "narrow" ? "max-w-3xl" : "max-w-5xl",
        first && "pt-16",
      )}
    >
      {s.heading ? (
        <Heading as={first ? "h1" : "h2"} className={cn("mb-8", first && "text-4xl sm:text-5xl")}>
          {s.heading}
        </Heading>
      ) : null}
      <RichText text={s.body} />
    </section>
  );
}

export async function FaqList({
  heading,
  group,
  first,
}: {
  heading: string;
  group?: string;
  first?: boolean;
}) {
  const faqs = await listFaqs(getDb(), { publishedOnly: true, group: group || undefined });
  if (!faqs.length) return null;
  const groups = groupFaqs(faqs);
  return (
    <section className={cn("mx-auto max-w-3xl px-5 sm:px-8", first && "pt-16")}>
      {heading ? (
        <Heading as={first ? "h1" : "h2"} className="mb-8">
          {heading}
        </Heading>
      ) : null}
      <div className="space-y-10">
        {groups.map((g) => (
          <div key={g.group}>
            {groups.length > 1 || !group ? (
              <h3 className="mb-3 text-[12px] font-medium tracking-[0.14em] text-muted uppercase">
                {g.group}
              </h3>
            ) : null}
            <div className="divide-y divide-line border-y border-line">
              {g.items.map((f) => (
                <details key={f.id} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[16px] font-medium">
                    {f.question}
                    <span
                      className="text-xl leading-none text-muted transition group-open:rotate-45"
                      aria-hidden
                    >
                      +
                    </span>
                  </summary>
                  <RichText text={f.answer} className="mt-3 text-[15px]" />
                </details>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Faq({ s, first }: Props<"faq">) {
  return <FaqList heading={s.heading} group={s.group} first={first} />;
}

export async function ContactBlock({ s }: { s: SectionSettings<"contact"> }) {
  const p = await getSetting(getDb(), "store.profile");
  const wa = p.whatsappNumber.replace(/[^\d]/g, "");
  const address = [p.addressLine1, p.addressLine2, p.city, p.province, p.postalCode]
    .filter(Boolean)
    .join(", ");
  const rows = [
    s.showEmail && p.supportEmail
      ? { icon: Mail, label: p.supportEmail, href: `mailto:${p.supportEmail}` }
      : null,
    s.showPhone && p.supportPhone
      ? { icon: Phone, label: p.supportPhone, href: `tel:${p.supportPhone.replace(/\s/g, "")}` }
      : null,
    s.showWhatsApp && wa ? { icon: MessageCircle, label: "WhatsApp us", href: `https://wa.me/${wa}` } : null,
    s.showAddress && address ? { icon: Heart, label: address, href: "" } : null,
  ].filter((r) => r !== null);
  return (
    <section className="mx-auto max-w-3xl px-5 sm:px-8">
      <div className="rounded-[var(--radius-xl)] bg-mist p-10 text-center">
        {s.heading ? <Heading>{s.heading}</Heading> : null}
        {s.body ? <p className="mt-3 text-muted">{s.body}</p> : null}
        {rows.length ? (
          <ul className="mt-8 flex flex-wrap justify-center gap-x-8 gap-y-3 text-[15px]">
            {rows.map((r) => (
              <li key={r.label} className="flex items-center gap-2">
                <r.icon size={17} strokeWidth={1.6} className="text-gold-deep" aria-hidden />
                {r.href ? (
                  <a
                    href={r.href}
                    className="hover:underline"
                    {...(r.href.startsWith("https://")
                      ? { target: "_blank", rel: "noopener noreferrer" }
                      : {})}
                  >
                    {r.label}
                  </a>
                ) : (
                  r.label
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

function Contact({ s }: Props<"contact">) {
  return <ContactBlock s={s} />;
}

// biome-ignore lint/suspicious/noExplicitAny: each renderer receives its own section's parsed settings
const RENDERERS: Record<SectionType, (p: Props<any>) => ReactNode | Promise<ReactNode>> = {
  hero: Hero,
  product_grid: Products,
  collection_grid: Collections,
  split: Split,
  verse: Verse,
  baptism_cta: BaptismCta,
  gift_boxes: GiftBoxes,
  testimonials: Testimonials,
  trust_bar: TrustBar,
  rich_text: Text,
  faq: Faq,
  contact: Contact,
};

/** Render a page's sections. Settings were validated on save; defaults fill anything added since. */
export async function Sections({ sections }: { sections: PageSection[] }) {
  const visible = sections.filter((s) => !s.hidden && s.type in SECTIONS);
  const ids = sectionMediaIds(visible);
  const rows = ids.length
    ? await cached(`sections:media:${[...ids].sort().join(",")}`, ["media"], 60_000, () =>
        getDb().select().from(schema.media).where(inArray(schema.media.id, ids)),
      )
    : [];
  const media: Media = new Map(
    rows.map((m) => [m.id, { id: m.id, widths: m.widths, width: m.width, height: m.height, alt: m.alt }]),
  );
  return (
    <div className="space-y-24 pb-8 sm:space-y-28">
      {visible.map((sec, i) => {
        const type = sec.type as SectionType;
        const Render = RENDERERS[type];
        const settings = { ...SECTIONS[type].defaults, ...sec.settings };
        return (
          <div key={sec.id} data-section={type}>
            <Render s={settings} media={media} first={i === 0} />
          </div>
        );
      })}
    </div>
  );
}
