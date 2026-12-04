"use client";

import { Minus, Plus } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useActionState, useMemo, useState } from "react";
import { cn } from "@/ui/cn";
import { formatMoney } from "@/ui/format";
import { type MediaRef, mediaSrc, mediaSrcSet } from "@/ui/media";
import { idleStore, type StoreState } from "./action-state";
import { useBag } from "./bag-context";
import { addToCartAction } from "./cart-actions";

export interface PanelVariant {
  id: string;
  title: string;
  options: Record<string, string>;
  priceCents: number;
  compareAtCents: number | null;
  stock: { tone: "ok" | "low" | "out" | "lead"; text: string };
  /** null when not limited. */
  available: number | null;
}

export interface PanelAddon {
  variantId: string;
  title: string;
  priceCents: number;
  maxQuantity: number;
  image: MediaRef | null;
}

export interface PanelProps {
  productId: string;
  kind: string;
  title: string;
  subtitle: string;
  options: { name: string; values: string[] }[];
  variants: PanelVariant[];
  images: { id: string; optionValue: string | null; media: MediaRef }[];
  priceBreaks: { minQty: number; unitPriceCents: number }[];
  quotes: { id: string; text: string }[];
  addons: PanelAddon[];
  boxItems: { label: string; quantity: number }[];
  giftMessageMax: number;
  maxQuantity: number;
  hasSizeGuide: boolean;
  /** Save-for-later control, rendered beside the add to bag button. */
  wishlist?: ReactNode;
}

function Stepper({
  value,
  onChange,
  min,
  max,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  label: string;
}) {
  return (
    <div className="inline-flex h-11 items-center rounded-full border border-line">
      <button
        type="button"
        className="flex h-11 w-11 items-center justify-center disabled:opacity-30"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label={`Fewer ${label}`}
      >
        <Minus size={15} />
      </button>
      <span className="w-8 text-center text-[15px] tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="flex h-11 w-11 items-center justify-center disabled:opacity-30"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label={`More ${label}`}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}

const longDate = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
};

export function PurchasePanel(p: PanelProps) {
  const first = p.variants.find((v) => v.stock.tone !== "out") ?? p.variants[0];
  const [selected, setSelected] = useState<Record<string, string>>(first?.options ?? {});
  const [qty, setQty] = useState(1);
  const [quoteId, setQuoteId] = useState(p.quotes[0]?.id ?? "");
  const [date, setDate] = useState("");
  const [message, setMessage] = useState("");
  const [addonQty, setAddonQty] = useState<Record<string, number>>({});
  const bag = useBag();
  // The badge counts up as soon as the button is pressed; if the server refuses, it falls back.
  const [state, action, pending] = useActionState(async (prev: StoreState, form: FormData) => {
    bag.bump(Number(form.get("quantity")) || 1);
    return addToCartAction(prev, form);
  }, idleStore);

  const variant = useMemo(
    () =>
      p.variants.find((v) => p.options.every((o) => v.options[o.name] === selected[o.name])) ??
      (p.options.length ? undefined : p.variants[0]),
    [p.variants, p.options, selected],
  );
  const optionValueImages = p.images.filter(
    (i) => i.optionValue && Object.values(selected).includes(i.optionValue),
  );
  const gallery = optionValueImages.length
    ? [...optionValueImages, ...p.images.filter((i) => !i.optionValue)]
    : p.images;
  const [active, setActive] = useState(0);
  const main = gallery[Math.min(active, gallery.length - 1)];

  const breakPrice = p.priceBreaks.filter((b) => qty >= b.minQty).sort((a, b) => b.minQty - a.minQty)[0];
  const unit = variant
    ? Math.min(variant.priceCents, breakPrice?.unitPriceCents ?? Number.POSITIVE_INFINITY)
    : 0;
  const addonsTotal = p.addons.reduce((s, a) => s + (addonQty[a.variantId] ?? 0) * a.priceCents, 0);
  const total = (unit + addonsTotal) * qty;
  const maxQty = Math.min(p.maxQuantity, variant?.available ?? p.maxQuantity);
  const soldOut = !variant || variant.stock.tone === "out";
  const quote = p.quotes.find((q) => q.id === quoteId);
  const needsBaptism = p.kind === "baptism" && (!quoteId || !date);

  const valueState = (name: string, value: string) => {
    const match = p.variants.filter(
      (v) =>
        v.options[name] === value &&
        p.options.every((o) => o.name === name || v.options[o.name] === selected[o.name]),
    );
    if (!match.length) return "none";
    return match.every((v) => v.stock.tone === "out") ? "out" : "ok";
  };

  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
      <div className="lg:sticky lg:top-24 lg:self-start">
        <div className="aspect-[4/5] overflow-hidden rounded-[var(--radius-lg)] bg-mist">
          {main ? (
            // biome-ignore lint/performance/noImgElement: served pre-sized from /media
            <img
              key={main.id}
              src={mediaSrc(main.media, 1280)}
              srcSet={mediaSrcSet(main.media)}
              sizes="(min-width: 1024px) 55vw, 100vw"
              alt={main.media.alt ?? p.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full items-center justify-center font-display text-3xl text-muted italic">
              {p.title}
            </div>
          )}
        </div>
        {gallery.length > 1 ? (
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {gallery.map((g, i) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setActive(i)}
                className={cn(
                  "h-20 w-16 shrink-0 overflow-hidden rounded-[var(--radius-sm)] border-2",
                  i === active ? "border-ink" : "border-transparent",
                )}
                aria-label={`Photo ${i + 1}`}
                aria-current={i === active}
              >
                {/* biome-ignore lint/performance/noImgElement: thumbnail */}
                <img src={mediaSrc(g.media, 320)} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <form action={action} className="space-y-8">
        <input type="hidden" name="productId" value={p.productId} />
        <input type="hidden" name="variantId" value={variant?.id ?? ""} />
        <input type="hidden" name="quantity" value={qty} />
        <div>
          <h1 className="font-display text-4xl leading-tight font-medium sm:text-5xl">{p.title}</h1>
          {p.subtitle ? <p className="mt-2 text-[16px] text-muted">{p.subtitle}</p> : null}
          <p className="mt-5 text-xl">
            {variant ? formatMoney(unit) : "Choose an option"}
            {variant && unit < variant.priceCents ? (
              <s className="ml-2 text-[16px] text-muted">{formatMoney(variant.priceCents)}</s>
            ) : null}
            {variant?.compareAtCents && variant.compareAtCents > unit && unit === variant.priceCents ? (
              <s className="ml-2 text-[16px] text-muted">{formatMoney(variant.compareAtCents)}</s>
            ) : null}
          </p>
        </div>

        {p.options.map((o) => (
          <fieldset key={o.name}>
            <legend className="mb-3 flex w-full items-center justify-between text-[14px]">
              <span>
                {o.name}: <span className="text-muted">{selected[o.name]}</span>
              </span>
              {p.hasSizeGuide && /size/i.test(o.name) ? (
                <a href="#size-guide" className="text-[13px] text-ink-soft underline">
                  Size guide
                </a>
              ) : null}
            </legend>
            <div className="flex flex-wrap gap-2">
              {o.values.map((val) => {
                const s = valueState(o.name, val);
                const on = selected[o.name] === val;
                return (
                  <button
                    key={val}
                    type="button"
                    disabled={s === "none"}
                    onClick={() => {
                      setSelected({ ...selected, [o.name]: val });
                      setActive(0);
                    }}
                    aria-pressed={on}
                    className={cn(
                      "min-w-12 rounded-full border px-4 py-2.5 text-[14px] transition",
                      on ? "border-ink bg-ink text-paper" : "border-line hover:border-ink",
                      s === "out" && !on && "text-muted line-through",
                      s === "none" && "cursor-not-allowed opacity-30",
                    )}
                  >
                    {val}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        {p.kind === "baptism" ? (
          <div className="space-y-5 rounded-[var(--radius-lg)] border border-line p-5">
            <fieldset>
              <legend className="mb-3 text-[14px]">Choose your quote</legend>
              <div className="space-y-2">
                {p.quotes.map((q) => (
                  <label
                    key={q.id}
                    className={cn(
                      "flex cursor-pointer gap-3 rounded-[var(--radius-md)] border p-4 transition",
                      quoteId === q.id ? "border-ink bg-mist" : "border-line hover:border-ink-soft",
                    )}
                  >
                    <input
                      type="radio"
                      name="quoteId"
                      value={q.id}
                      checked={quoteId === q.id}
                      onChange={() => setQuoteId(q.id)}
                      className="mt-1 accent-ink"
                    />
                    <span className="font-display text-[18px] leading-snug italic">{q.text}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block">
              <span className="mb-2 block text-[14px]">Baptism date, as printed</span>
              <input
                type="date"
                name="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="h-11 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] focus:border-ink focus:outline-none"
              />
            </label>
            <div className="rounded-[var(--radius-md)] bg-ink px-6 py-10 text-center">
              <p className="sr-only">Print preview</p>
              <p className="mx-auto max-w-xs font-display text-[22px] leading-snug text-paper italic">
                {quote?.text ?? "Your quote"}
              </p>
              <div className="mx-auto my-4 h-px w-10 bg-gold" aria-hidden />
              <p className="text-[12px] font-medium tracking-[0.24em] text-gold uppercase">
                {date ? longDate(date) : "Your date"}
              </p>
            </div>
            <p className="text-[13px] text-muted">
              Personalised shirts are printed for you, so they can only be returned if faulty.
            </p>
          </div>
        ) : null}

        {p.kind === "gift_box" ? (
          <div className="space-y-5">
            {p.boxItems.length ? (
              <div>
                <p className="mb-3 text-[14px]">In the box</p>
                <ul className="space-y-1.5 text-[14px] text-ink-soft">
                  {p.boxItems.map((b) => (
                    <li key={b.label} className="flex gap-2">
                      <span className="text-gold-deep">{b.quantity > 1 ? `${b.quantity}×` : "·"}</span>{" "}
                      {b.label}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {p.addons.length ? (
              <fieldset>
                <legend className="mb-3 text-[14px]">Add something extra</legend>
                <div className="divide-y divide-line rounded-[var(--radius-lg)] border border-line">
                  {p.addons.map((a) => (
                    <div key={a.variantId} className="flex items-center gap-4 p-3">
                      {a.image ? (
                        // biome-ignore lint/performance/noImgElement: thumbnail
                        <img
                          src={mediaSrc(a.image, 320)}
                          alt=""
                          className="h-14 w-14 rounded-[var(--radius-sm)] object-cover"
                        />
                      ) : null}
                      <div className="flex-1 text-[14px]">
                        <p>{a.title}</p>
                        <p className="text-muted">+{formatMoney(a.priceCents)}</p>
                      </div>
                      <input type="hidden" name={`addon.${a.variantId}`} value={addonQty[a.variantId] ?? 0} />
                      <Stepper
                        value={addonQty[a.variantId] ?? 0}
                        onChange={(n) => setAddonQty({ ...addonQty, [a.variantId]: n })}
                        min={0}
                        max={a.maxQuantity}
                        label={a.title}
                      />
                    </div>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <label className="block">
              <span className="mb-2 flex justify-between text-[14px]">
                <span>Gift message card</span>
                <span className="text-muted">
                  {message.length}/{p.giftMessageMax}
                </span>
              </span>
              <textarea
                name="giftMessage"
                value={message}
                onChange={(e) => setMessage(e.target.value.slice(0, p.giftMessageMax))}
                rows={3}
                placeholder="Optional. We print it on a card inside the box."
                className="w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 py-3 text-[15px] focus:border-ink focus:outline-none"
              />
            </label>
          </div>
        ) : null}

        {p.priceBreaks.length ? (
          <div className="rounded-[var(--radius-md)] bg-mist p-4 text-[14px]">
            <p className="mb-2 font-medium">Ordering for a group?</p>
            <ul className="space-y-1 text-ink-soft">
              {p.priceBreaks.map((b) => (
                <li key={b.minQty} className={cn(breakPrice?.minQty === b.minQty && "font-medium text-ink")}>
                  {b.minQty} or more: {formatMoney(b.unitPriceCents)} each
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] text-muted">
              Mix sizes and it still counts. Need 50 or more?{" "}
              <Link href="/bulk" className="underline">
                Ask for a quote
              </Link>
              .
            </p>
          </div>
        ) : null}

        <div className="space-y-4 border-t border-line pt-6">
          {variant ? (
            <p
              className={cn(
                "text-[14px]",
                variant.stock.tone === "out"
                  ? "text-danger"
                  : variant.stock.tone === "low"
                    ? "text-warning"
                    : "text-ink-soft",
              )}
            >
              {variant.stock.text}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Stepper value={qty} onChange={setQty} min={1} max={Math.max(1, maxQty)} label="items" />
            <button
              type="submit"
              disabled={pending || soldOut || needsBaptism}
              className="h-12 flex-1 rounded-full bg-ink px-8 text-[15px] font-medium text-paper transition hover:bg-ink-soft disabled:opacity-40"
            >
              {pending ? "Adding…" : soldOut ? "Sold out" : `Add to bag · ${formatMoney(total)}`}
            </button>
            {p.wishlist}
          </div>
          {needsBaptism && !soldOut ? (
            <p className="text-[13px] text-muted">Choose a quote and enter the date to continue.</p>
          ) : null}
          <div aria-live="polite">
            {state.message ? (
              <p className={cn("text-[14px]", state.ok ? "text-success" : "text-danger")}>
                {state.message}
                {state.ok ? (
                  <>
                    {" "}
                    <Link href="/cart" className="font-medium text-ink underline">
                      View bag
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
        </div>
      </form>
    </div>
  );
}
