"use client";

import Link from "next/link";
import { type ReactNode, useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Address } from "@/db/schema/commerce";
import { cn } from "@/ui/cn";
import { formatMoney } from "@/ui/format";
import { SubmissionKey, useSubmissionKey } from "@/ui/submission-key";
import { idleStore } from "./action-state";
import {
  type DeliveryResult,
  deliveryOptionsAction,
  placeOrderAction,
  saveContactAction,
} from "./checkout-actions";
import { LockerPicker, type PickedLocker } from "./locker-picker";

type Option = DeliveryResult["options"][number];

export interface LockerChoice {
  id: string;
  name: string;
  address: string;
}

export interface CheckoutProps {
  provinces: readonly string[];
  paymentMethods: { method: string; label: string; detail: string }[];
  pickup: { enabled: boolean; address: string; hours: string };
  /** Pudo (door and lockers). search: customers pick from Pudo's own list (Pudo set up in Integrations). */
  lockers: { enabled: boolean; finderUrl: string; search: boolean };
  subtotalCents: number;
  discountCents: number;
  vatRatePercent: number | null;
  initial: {
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    whatsappOptIn: boolean;
    address: Record<string, string> | null;
  };
  summary: ReactNode;
  /** Set when a customer is signed in: their email is fixed to the account. */
  signedInEmail?: string;
  savedAddresses?: { id: string; address: Address }[];
}

const inputCls =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger read-only:bg-mist read-only:text-ink-soft";

function F({
  label,
  name,
  error,
  className,
  ...rest
}: {
  label: string;
  name: string;
  error?: string;
  className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[13px] text-ink-soft">{label}</span>
      <input name={name} aria-invalid={error ? true : undefined} className={inputCls} {...rest} />
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : null}
    </label>
  );
}

export function CheckoutForm(p: CheckoutProps) {
  const [state, action, pending] = useActionState(placeOrderAction, idleStore);
  const submissionKey = useSubmissionKey(state);
  // Pudo delivers to the door and to lockers; without it, collection is the only way.
  const [type, setType] = useState<"delivery" | "locker" | "pickup">(
    p.lockers.enabled || !p.pickup.enabled ? "delivery" : "pickup",
  );
  const [addr, setAddr] = useState<Record<string, string>>(
    p.initial.address ?? {
      line1: "",
      line2: "",
      suburb: "",
      city: "",
      province: "",
      postalCode: "",
      company: "",
    },
  );
  const [contact, setContact] = useState({ ...p.initial });
  const [lockerText, setLockerText] = useState("");
  const [picked, setPicked] = useState<PickedLocker | null>(null);
  const typedLocker: LockerChoice | null = useMemo(() => {
    const name = lockerText.trim().replace(/\s+/g, " ");
    return name.length >= 3
      ? { id: name.toLowerCase().slice(0, 60), name: name.slice(0, 120), address: "" }
      : null;
  }, [lockerText]);
  const locker: LockerChoice | null = p.lockers.search
    ? picked && { id: picked.id, name: picked.name, address: picked.address }
    : typedLocker;
  const lockerKey = locker?.id ?? "";
  const [options, setOptions] = useState<Option[]>([]);
  const [quoteId, setQuoteId] = useState("");
  const [loading, setLoading] = useState(false);
  const [deliveryMsg, setDeliveryMsg] = useState("");
  const [payment, setPayment] = useState(p.paymentMethods[0]?.method ?? "");
  const errors = state.fieldErrors ?? {};
  const seq = useRef(0);

  useEffect(() => {
    if (state.ok && state.redirect) window.location.assign(state.redirect);
  }, [state]);

  const addressComplete = Boolean(
    addr.line1 &&
      addr.city &&
      addr.province &&
      /^\d{4}$/.test(addr.postalCode ?? "") &&
      contact.firstName &&
      contact.lastName &&
      contact.phone.length >= 9,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the locker is keyed by its id
  const fetchOptions = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setDeliveryMsg("");
    const res = await deliveryOptionsAction({
      address:
        type === "pickup"
          ? null
          : {
              ...addr,
              firstName: contact.firstName,
              lastName: contact.lastName,
              phone: contact.phone,
              line2: addr.line2 || undefined,
              suburb: addr.suburb || undefined,
              company: addr.company || undefined,
            },
      lockerId: type === "locker" ? locker?.id : undefined,
      lockerName: type === "locker" ? locker?.name : undefined,
    });
    if (n !== seq.current) return;
    setLoading(false);
    const wanted = res.options.filter((o) =>
      type === "pickup"
        ? o.method === "pickup"
        : type === "locker"
          ? o.method === "pudo"
          : o.method === "pudo_door",
    );
    setOptions(wanted);
    setDeliveryMsg(
      res.ok
        ? wanted.length
          ? ""
          : type === "locker" && res.lockerNotice
            ? `${res.lockerNotice} Choose courier delivery instead.`
            : "No delivery option for this address. Please contact us."
        : res.message,
    );
    setQuoteId((prev) => (wanted.some((o) => o.quoteId === prev) ? prev : (wanted[0]?.quoteId ?? "")));
  }, [addr, contact.firstName, contact.lastName, contact.phone, type, lockerKey]);

  useEffect(() => {
    if (
      type === "pickup" ||
      (type === "locker" && lockerKey && addressComplete) ||
      (type === "delivery" && addressComplete)
    ) {
      const t = setTimeout(fetchOptions, 500);
      return () => clearTimeout(t);
    }
    setOptions([]);
    setQuoteId("");
  }, [type, addressComplete, fetchOptions, lockerKey]);

  const chosen = options.find((o) => o.quoteId === quoteId);
  // Where each price is for, so a locker price is never read as a price to the typed address.
  const destination = (o: Option) =>
    o.method === "pudo"
      ? o.detail
        ? `Collect from ${o.detail}`
        : null
      : o.method === "pickup"
        ? null
        : `To ${[addr.line1, addr.suburb || addr.city].filter(Boolean).join(", ")}`;
  const total = p.subtotalCents - p.discountCents + (chosen?.amountCents ?? 0);
  const vat = p.vatRatePercent ? Math.round((total * p.vatRatePercent) / (100 + p.vatRatePercent)) : 0;
  const tabs = useMemo(
    () => [
      ...(p.lockers.enabled
        ? [
            { key: "delivery" as const, label: "To my door" },
            { key: "locker" as const, label: "Pudo locker" },
          ]
        : []),
      ...(p.pickup.enabled ? [{ key: "pickup" as const, label: "Collect" }] : []),
    ],
    [p.lockers.enabled, p.pickup.enabled],
  );

  const saveContact = () => {
    if (/^\S+@\S+\.\S+$/.test(contact.email)) {
      saveContactAction({
        email: contact.email,
        firstName: contact.firstName,
        phone: contact.phone,
        whatsappOptIn: contact.whatsappOptIn,
      }).catch(() => {});
    }
  };

  return (
    <form action={action} className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_400px]" noValidate>
      <SubmissionKey value={submissionKey} />
      <div className="space-y-10">
        <section className="space-y-4">
          <h2 className="text-[19px] font-medium">Contact</h2>
          <F
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={contact.email}
            readOnly={Boolean(p.signedInEmail)}
            onChange={(e) => setContact({ ...contact, email: e.target.value })}
            onBlur={saveContact}
            error={errors.email}
          />
          {p.signedInEmail ? (
            <p className="-mt-2 text-[13px] text-muted">Signed in. This order is saved to your account.</p>
          ) : (
            <p className="-mt-2 text-[13px] text-muted">
              Have an account?{" "}
              <Link href="/account/login?next=/checkout" className="underline">
                Sign in
              </Link>{" "}
              for your saved addresses, or check out as a guest.
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <F
              label="First name"
              name="firstName"
              autoComplete="given-name"
              required
              value={contact.firstName}
              onChange={(e) => setContact({ ...contact, firstName: e.target.value })}
              onBlur={saveContact}
              error={errors.firstName}
            />
            <F
              label="Last name"
              name="lastName"
              autoComplete="family-name"
              required
              value={contact.lastName}
              onChange={(e) => setContact({ ...contact, lastName: e.target.value })}
              error={errors.lastName}
            />
          </div>
          <F
            label="Mobile number"
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            placeholder="082 123 4567"
            value={contact.phone}
            onChange={(e) => setContact({ ...contact, phone: e.target.value })}
            onBlur={saveContact}
            error={errors.phone}
          />
          <label className="flex items-start gap-3 text-[14px] text-ink-soft">
            <input
              type="checkbox"
              name="whatsappOptIn"
              checked={contact.whatsappOptIn}
              onChange={(e) => setContact({ ...contact, whatsappOptIn: e.target.checked })}
              onBlur={saveContact}
              className="mt-1 accent-ink"
            />
            Send me order updates and reminders on WhatsApp. You can stop them at any time.
          </label>
        </section>

        <section className="space-y-4">
          <h2 className="text-[19px] font-medium">Delivery</h2>
          <input type="hidden" name="deliveryType" value={type} />
          {tabs.length > 1 ? (
            <fieldset
              className="grid gap-2"
              style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
            >
              <legend className="sr-only">Delivery type</legend>
              {tabs.map((t) => (
                <label
                  key={t.key}
                  className={cn(
                    "flex h-12 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border text-[14px] transition has-[:focus-visible]:outline-2",
                    type === t.key ? "border-ink bg-ink text-paper" : "border-line hover:border-ink",
                  )}
                >
                  <input
                    type="radio"
                    className="sr-only"
                    checked={type === t.key}
                    onChange={() => setType(t.key)}
                  />
                  {t.label}
                </label>
              ))}
            </fieldset>
          ) : null}

          {locker && type === "locker" ? (
            <>
              <input type="hidden" name="lockerId" value={locker.id} />
              <input type="hidden" name="lockerName" value={locker.name} />
              <input type="hidden" name="lockerAddress" value={locker.address} />
            </>
          ) : null}

          {type === "pickup" ? (
            <div className="rounded-[var(--radius-md)] bg-mist p-4 text-[14px]">
              <p className="font-medium">Collect from our studio, free</p>
              <p className="mt-1 whitespace-pre-line text-ink-soft">{p.pickup.address}</p>
              {p.pickup.hours ? <p className="mt-1 text-muted">{p.pickup.hours}</p> : null}
              <p className="mt-2 text-muted">We email you when your order is ready.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {type === "locker" && p.lockers.search ? (
                <div className="space-y-2 sm:col-span-2">
                  <LockerPicker value={picked} onChange={setPicked} error={errors.locker} />
                  <p className="text-[13px] text-muted">
                    The price is for delivery to the locker you choose here. Pudo sends you a collection code
                    when your parcel is in it. Your address below is only for your invoice.
                  </p>
                </div>
              ) : null}
              {type === "locker" && !p.lockers.search ? (
                <div className="space-y-2 sm:col-span-2">
                  <F
                    label="Your Pudo locker"
                    name="lockerSearch"
                    placeholder="Locker name or code, for example Engen Rivonia"
                    value={lockerText}
                    onChange={(e) => setLockerText(e.target.value)}
                    error={errors.locker}
                  />
                  <p className="text-[13px] text-muted">
                    {p.lockers.finderUrl ? (
                      <>
                        <a href={p.lockers.finderUrl} target="_blank" rel="noreferrer" className="underline">
                          Find your nearest locker
                        </a>
                        , then type its name here.{" "}
                      </>
                    ) : null}
                    Pudo sends you a collection code when your parcel is in the locker. Your address below is
                    only for the courier's records and your invoice.
                  </p>
                </div>
              ) : null}
              {p.savedAddresses && p.savedAddresses.length > 1 ? (
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-[13px] text-ink-soft">Saved addresses</span>
                  <select
                    className={inputCls}
                    defaultValue=""
                    onChange={(e) => {
                      const a = p.savedAddresses?.find((x) => x.id === e.target.value)?.address;
                      if (!a) return;
                      setAddr({
                        line1: a.line1,
                        line2: a.line2 ?? "",
                        suburb: a.suburb ?? "",
                        city: a.city,
                        province: a.province,
                        postalCode: a.postalCode,
                        company: a.company ?? "",
                      });
                      setContact({
                        ...contact,
                        firstName: a.firstName,
                        lastName: a.lastName,
                        phone: a.phone,
                      });
                    }}
                  >
                    <option value="" disabled>
                      Choose a saved address
                    </option>
                    {p.savedAddresses.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.address.line1}, {x.address.city}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <F
                label="Street address"
                name="address.line1"
                autoComplete="address-line1"
                className="sm:col-span-2"
                value={addr.line1}
                onChange={(e) => setAddr({ ...addr, line1: e.target.value })}
                error={errors["address.line1"]}
              />
              <F
                label="Apartment, complex, unit (optional)"
                name="address.line2"
                autoComplete="address-line2"
                className="sm:col-span-2"
                value={addr.line2}
                onChange={(e) => setAddr({ ...addr, line2: e.target.value })}
              />
              <F
                label="Suburb"
                name="address.suburb"
                value={addr.suburb}
                onChange={(e) => setAddr({ ...addr, suburb: e.target.value })}
              />
              <F
                label="City or town"
                name="address.city"
                autoComplete="address-level2"
                value={addr.city}
                onChange={(e) => setAddr({ ...addr, city: e.target.value })}
                error={errors["address.city"]}
              />
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-ink-soft">Province</span>
                <select
                  name="address.province"
                  value={addr.province}
                  onChange={(e) => setAddr({ ...addr, province: e.target.value })}
                  className={inputCls}
                  aria-invalid={errors["address.province"] ? true : undefined}
                >
                  <option value="">Choose</option>
                  {p.provinces.map((pr) => (
                    <option key={pr} value={pr}>
                      {pr}
                    </option>
                  ))}
                </select>
                {errors["address.province"] ? (
                  <span className="mt-1 block text-[12px] text-danger">{errors["address.province"]}</span>
                ) : null}
              </label>
              <F
                label="Postal code"
                name="address.postalCode"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={4}
                value={addr.postalCode}
                onChange={(e) => setAddr({ ...addr, postalCode: e.target.value.replace(/\D/g, "") })}
                error={errors["address.postalCode"]}
              />
            </div>
          )}

          <input type="hidden" name="quoteId" value={quoteId} />
          <div aria-live="polite" className="space-y-2">
            {loading ? <p className="text-[14px] text-muted">Getting delivery prices…</p> : null}
            {!loading && deliveryMsg ? <p className="text-[14px] text-danger">{deliveryMsg}</p> : null}
            {!loading && type !== "pickup" && !addressComplete ? (
              <p className="text-[14px] text-muted">
                Enter your name, number and address to see delivery prices.
              </p>
            ) : null}
            {!loading &&
              options.map((o) => (
                <label
                  key={o.quoteId}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-[var(--radius-md)] border p-4 text-[14px]",
                    quoteId === o.quoteId ? "border-ink" : "border-line",
                  )}
                >
                  <input
                    type="radio"
                    checked={quoteId === o.quoteId}
                    onChange={() => setQuoteId(o.quoteId)}
                    className="accent-ink"
                  />
                  <span className="flex-1">
                    {o.serviceName}
                    {destination(o) ? (
                      <span className="block text-[13px] text-ink-soft">{destination(o)}</span>
                    ) : null}
                    {o.estimate ? <span className="block text-[13px] text-muted">{o.estimate}</span> : null}
                  </span>
                  <span className="font-medium">
                    {o.amountCents === 0 ? "Free" : formatMoney(o.amountCents)}
                  </span>
                  {o.amountCents === 0 && o.listAmountCents > 0 ? (
                    <s className="text-[13px] text-muted">{formatMoney(o.listAmountCents)}</s>
                  ) : null}
                </label>
              ))}
            {errors.quoteId ? <p className="text-[13px] text-danger">{errors.quoteId}</p> : null}
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="text-[19px] font-medium">Payment</h2>
          {p.paymentMethods.length ? (
            p.paymentMethods.map((m) => (
              <label
                key={m.method}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border p-4 text-[14px]",
                  payment === m.method ? "border-ink" : "border-line",
                )}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value={m.method}
                  checked={payment === m.method}
                  onChange={() => setPayment(m.method)}
                  className="mt-1 accent-ink"
                />
                <span>
                  <span className="font-medium">{m.label}</span>
                  <span className="block text-[13px] text-muted">{m.detail}</span>
                </span>
              </label>
            ))
          ) : (
            <p className="text-[14px] text-danger">
              Payments are not set up yet. Please contact us to order.
            </p>
          )}
        </section>

        <section className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-ink-soft">Order note (optional)</span>
            <textarea
              name="note"
              rows={2}
              maxLength={500}
              className="w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 py-3 text-[15px] focus:border-ink focus:outline-none"
            />
          </label>
          <label className="flex items-start gap-3 text-[14px]">
            <input
              type="checkbox"
              name="acceptTerms"
              required
              className="mt-1 accent-ink"
              aria-invalid={errors.acceptTerms ? true : undefined}
            />
            <span>
              I accept the{" "}
              <Link href="/pages/terms" target="_blank" className="underline">
                terms
              </Link>
              ,{" "}
              <Link href="/pages/returns" target="_blank" className="underline">
                returns policy
              </Link>{" "}
              and{" "}
              <Link href="/pages/privacy" target="_blank" className="underline">
                privacy policy
              </Link>
              .
            </span>
          </label>
          {errors.acceptTerms ? <p className="text-[13px] text-danger">{errors.acceptTerms}</p> : null}
        </section>
      </div>

      <aside className="h-fit space-y-5 rounded-[var(--radius-lg)] bg-mist p-6 lg:sticky lg:top-24">
        {p.summary}
        <dl className="space-y-2 border-t border-line pt-5 text-[14px]">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd>{formatMoney(p.subtotalCents)}</dd>
          </div>
          {p.discountCents ? (
            <div className="flex justify-between text-success">
              <dt>Discount</dt>
              <dd>−{formatMoney(p.discountCents)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted">Delivery</dt>
            <dd>
              {chosen ? (chosen.amountCents ? formatMoney(chosen.amountCents) : "Free") : "Choose above"}
            </dd>
          </div>
          <div className="flex justify-between border-t border-line pt-3 text-[17px] font-medium">
            <dt>Total</dt>
            <dd>{formatMoney(total)}</dd>
          </div>
          {vat ? (
            <p className="text-right text-[12px] text-muted">Includes VAT of {formatMoney(vat)}</p>
          ) : null}
        </dl>
        <button
          type="submit"
          disabled={pending || !quoteId || !payment || (state.ok && Boolean(state.redirect))}
          className="h-13 w-full rounded-full bg-ink py-3.5 text-[15px] font-medium text-paper transition hover:bg-ink-soft disabled:opacity-40"
        >
          {pending || (state.ok && state.redirect)
            ? "Placing order…"
            : payment === "eft"
              ? "Place order"
              : `Pay ${formatMoney(total)}`}
        </button>
        <div aria-live="assertive">
          {!state.ok && state.message ? <p className="text-[14px] text-danger">{state.message}</p> : null}
        </div>
      </aside>
    </form>
  );
}
