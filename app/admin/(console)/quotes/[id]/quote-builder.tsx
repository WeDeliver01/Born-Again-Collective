"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/ui/button";
import { Field, Input, Select } from "@/ui/form";
import { formatMoney } from "@/ui/format";
import { sendQuoteAction } from "../actions";

export interface BuilderProduct {
  variantId: string;
  label: string;
  priceCents: number;
  available: number | null;
}

interface Line {
  key: number;
  variantId: string;
  description: string;
  quantity: string;
  price: string;
}

const toCents = (r: string) => Math.round(Number(r.replace(",", ".").replace(/\s/g, "")) * 100);

export function QuoteBuilder({
  quoteId,
  products,
  requested,
  contact,
  provinces,
  defaultShippingCents,
}: {
  quoteId: string;
  products: BuilderProduct[];
  requested: { description: string; quantity: number }[];
  contact: { firstName: string; lastName: string; phone: string };
  provinces: readonly string[];
  defaultShippingCents: number;
}) {
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(
    requested.map((r, i) => ({
      key: i,
      variantId: "",
      description: r.description,
      quantity: String(r.quantity),
      price: "",
    })),
  );
  const [nextKey, setNextKey] = useState(requested.length);
  const [delivery, setDelivery] = useState<"courier_guy" | "pickup">("courier_guy");
  const [shipping, setShipping] = useState((defaultShippingCents / 100).toFixed(2));
  const [addr, setAddr] = useState({
    ...contact,
    line1: "",
    line2: "",
    suburb: "",
    city: "",
    province: "",
    postalCode: "",
  });
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{
    ok: boolean;
    message: string;
    fieldErrors?: Record<string, string>;
  } | null>(null);

  const byId = useMemo(() => new Map(products.map((p) => [p.variantId, p])), [products]);
  const subtotal = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (toCents(l.price) || 0), 0);
  const total = subtotal + (toCents(shipping) || 0);
  const set = (key: number, patch: Partial<Line>) =>
    setLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const err = result?.fieldErrors ?? {};

  function send() {
    if (!window.confirm(`Send this quote for ${formatMoney(total)}? The customer is emailed a link to pay.`))
      return;
    setResult(null);
    start(async () => {
      const r = await sendQuoteAction(quoteId, {
        lines: lines.map((l) => ({
          variantId: l.variantId || undefined,
          description: l.description || undefined,
          quantity: Number(l.quantity) || 0,
          unitPriceCents: toCents(l.price),
        })),
        delivery,
        shippingCents: toCents(shipping) || 0,
        address:
          delivery === "pickup"
            ? null
            : {
                ...addr,
                line2: addr.line2 || undefined,
                suburb: addr.suburb || undefined,
                province: addr.province as never,
              },
        note,
      });
      setResult(r);
      if (r.ok && r.redirect) router.push(r.redirect);
    });
  }

  return (
    <div className="space-y-6 px-6 py-6">
      <div className="space-y-3">
        {lines.map((l, i) => {
          const p = l.variantId ? byId.get(l.variantId) : undefined;
          return (
            <div
              key={l.key}
              className="grid grid-cols-1 gap-3 rounded-[var(--radius-md)] bg-mist/60 p-4 sm:grid-cols-[1.6fr_1.4fr_90px_110px_auto]"
            >
              <Field label="Product" htmlFor={`v-${l.key}`}>
                <Select
                  id={`v-${l.key}`}
                  value={l.variantId}
                  onChange={(e) => {
                    const v = byId.get(e.target.value);
                    set(l.key, {
                      variantId: e.target.value,
                      price: l.price || (v ? (v.priceCents / 100).toFixed(2) : ""),
                    });
                  }}
                >
                  <option value="">Custom item</option>
                  {products.map((o) => (
                    <option key={o.variantId} value={o.variantId}>
                      {o.label} · {formatMoney(o.priceCents)}
                      {o.available !== null ? ` · ${o.available} left` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label={p ? "Note (optional)" : "Description"}
                htmlFor={`d-${l.key}`}
                error={err[`lines.${i}.description`]}
              >
                <Input
                  id={`d-${l.key}`}
                  value={l.description}
                  onChange={(e) => set(l.key, { description: e.target.value })}
                />
              </Field>
              <Field label="Qty" htmlFor={`q-${l.key}`} error={err[`lines.${i}.quantity`]}>
                <Input
                  id={`q-${l.key}`}
                  inputMode="numeric"
                  value={l.quantity}
                  onChange={(e) => set(l.key, { quantity: e.target.value })}
                />
              </Field>
              <Field label="Each (R)" htmlFor={`p-${l.key}`} error={err[`lines.${i}.unitPriceCents`]}>
                <Input
                  id={`p-${l.key}`}
                  inputMode="decimal"
                  value={l.price}
                  onChange={(e) => set(l.key, { price: e.target.value })}
                />
              </Field>
              <button
                type="button"
                aria-label="Remove line"
                className="mt-6 flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-paper hover:text-ink"
                onClick={() => setLines(lines.filter((x) => x.key !== l.key))}
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="inline-flex items-center gap-2 text-sm text-ink-soft underline hover:text-ink"
          onClick={() => {
            setLines([...lines, { key: nextKey, variantId: "", description: "", quantity: "1", price: "" }]);
            setNextKey(nextKey + 1);
          }}
        >
          <Plus size={15} /> Add a line
        </button>
        <p className="text-[13px] text-muted">
          Choose a product to hold its stock and use its title on the order. A custom item is for anything you
          make to order, and holds no stock.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Delivery" htmlFor="delivery">
          <Select
            id="delivery"
            value={delivery}
            onChange={(e) => setDelivery(e.target.value as "courier_guy" | "pickup")}
          >
            <option value="courier_guy">Courier to their door</option>
            <option value="pickup">Studio collection</option>
          </Select>
        </Field>
        <Field label="Delivery charge (R)" htmlFor="shipping">
          <Input
            id="shipping"
            inputMode="decimal"
            value={shipping}
            onChange={(e) => setShipping(e.target.value)}
          />
        </Field>
      </div>
      {delivery === "courier_guy" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {(
            [
              ["firstName", "First name"],
              ["lastName", "Last name"],
              ["phone", "Phone"],
              ["line1", "Street address"],
              ["line2", "Unit or complex"],
              ["suburb", "Suburb"],
              ["city", "City"],
            ] as const
          ).map(([k, label]) => (
            <Field key={k} label={label} htmlFor={`a-${k}`} error={err[`address.${k}`]}>
              <Input
                id={`a-${k}`}
                value={addr[k]}
                onChange={(e) => setAddr({ ...addr, [k]: e.target.value })}
              />
            </Field>
          ))}
          <Field label="Province" htmlFor="a-province" error={err["address.province"]}>
            <Select
              id="a-province"
              value={addr.province}
              onChange={(e) => setAddr({ ...addr, province: e.target.value })}
            >
              <option value="">Choose</option>
              {provinces.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field label="Postal code" htmlFor="a-postalCode" error={err["address.postalCode"]}>
            <Input
              id="a-postalCode"
              value={addr.postalCode}
              onChange={(e) => setAddr({ ...addr, postalCode: e.target.value })}
            />
          </Field>
        </div>
      ) : null}
      <Field label="Note to the customer on the order (optional)" htmlFor="note">
        <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
        <p className="text-sm text-ink-soft">
          Items {formatMoney(subtotal)} · Delivery {formatMoney(toCents(shipping) || 0)} ·{" "}
          <span className="font-semibold text-ink">Total {formatMoney(total)}</span>
        </p>
        <div className="flex items-center gap-4">
          {result && !result.ok ? (
            <p role="alert" className="text-sm text-danger">
              {result.message}
              {err.address ? ` ${err.address}` : ""}
            </p>
          ) : null}
          {result?.ok ? <p className="text-sm text-success">{result.message}</p> : null}
          <Button variant="gold" disabled={pending || !lines.length} onClick={send}>
            {pending ? "Sending" : "Send quote"}
          </Button>
        </div>
      </div>
    </div>
  );
}
