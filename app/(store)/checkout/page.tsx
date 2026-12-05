import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import type { Address } from "@/db/schema/commerce";
import { readCartId } from "@/server/cart/cookie";
import { loadCart } from "@/server/cart/service";
import { listAddresses } from "@/server/customers/service";
import { getCustomer } from "@/server/customers/session";
import { getIntegrationCredentials } from "@/server/integrations/service";
import { availablePaymentMethods, PAYMENT_LABELS } from "@/server/payments/methods";
import { PROVINCES } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { CheckoutForm } from "@/store/checkout-form";
import { LineDetails } from "@/store/line-summary";
import { Track } from "@/store/track";
import { formatMoney } from "@/ui/format";
import { mediaSrc } from "@/ui/media";

export const metadata: Metadata = { title: "Checkout", robots: { index: false } };

const PAYMENT_DETAIL: Record<string, string> = {
  yoco: "Visa, Mastercard, Apple Pay and Google Pay, through Yoco.",
  bobpay: "Instant EFT, card, Capitec Pay, SnapScan and more, through BobPay.",
  eft: "Pay into our bank account. We hold your items while you pay.",
};

function addressFields(a: Address): Record<string, string> {
  return {
    line1: a.line1,
    line2: a.line2 ?? "",
    suburb: a.suburb ?? "",
    city: a.city,
    province: a.province,
    postalCode: a.postalCode,
    company: a.company ?? "",
  };
}

export default async function CheckoutPage() {
  const id = await readCartId();
  const db = getDb();
  const cart = id ? await loadCart(db, id) : null;
  if (!cart || cart.lines.length === 0 || cart.hasProblems) redirect("/cart");
  const [methods, pickup, pudo, vat, window, pudoApi] = await Promise.all([
    availablePaymentMethods(db),
    getSetting(db, "shipping.pickup"),
    getSetting(db, "shipping.pudo"),
    getSetting(db, "tax.vat"),
    getSetting(db, "orders.payment_window"),
    getIntegrationCredentials(db, "pudo"),
  ]);
  const customer = await getCustomer();
  const saved = customer ? await listAddresses(db, customer.id) : [];
  const def = saved[0]?.address;
  const top = cart.lines.filter((l) => !l.parentId);
  const summary = (
    <ul className="space-y-4">
      {top.map((l) => {
        const kids = cart.lines.filter((c) => c.parentId === l.id);
        return (
          <li key={l.id} className="flex gap-3">
            <div className="relative h-16 w-14 shrink-0 overflow-hidden rounded-[var(--radius-sm)] bg-paper">
              {l.image ? (
                // biome-ignore lint/performance/noImgElement: thumbnail
                <img src={mediaSrc(l.image, 320)} alt="" className="h-full w-full object-cover" />
              ) : null}
              <span className="absolute -top-0 -right-0 flex h-5 min-w-5 items-center justify-center rounded-bl-[var(--radius-sm)] bg-ink px-1 text-[11px] text-paper">
                {l.quantity}
              </span>
            </div>
            <div className="flex-1 text-[14px]">
              <p className="font-medium">{l.productTitle}</p>
              <LineDetails variantTitle={l.variantTitle} personalisation={l.personalisation} />
              {kids.map((k) => (
                <p key={k.id} className="text-[13px] text-muted">
                  + {k.productTitle} × {k.quantity}
                </p>
              ))}
            </div>
            <p className="text-[14px]">
              {formatMoney(l.lineTotalCents + kids.reduce((s, k) => s + k.lineTotalCents, 0))}
            </p>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="mx-auto max-w-6xl px-5 pt-14 sm:px-8">
      <Track type="checkout_start" />
      <h1 className="mb-10 font-display text-4xl font-medium sm:text-5xl">Checkout</h1>
      <CheckoutForm
        provinces={PROVINCES}
        paymentMethods={methods.map((m) => ({
          method: m,
          label: PAYMENT_LABELS[m],
          detail:
            m === "eft"
              ? `${PAYMENT_DETAIL.eft} Orders not paid within ${window.eftHours} hours are cancelled.`
              : PAYMENT_DETAIL[m]!,
        }))}
        pickup={pickup}
        lockers={{
          enabled: pudo.enabled,
          finderUrl: pudo.finderUrl,
          search: pudo.enabled && Boolean(pudoApi?.config.apiKey),
        }}
        subtotalCents={cart.totals.subtotalCents}
        discountCents={cart.totals.discountCents}
        vatRatePercent={vat.enabled ? vat.ratePercent : null}
        signedInEmail={customer?.email}
        savedAddresses={saved.map((a) => ({ id: a.id, address: a.address }))}
        initial={{
          email: customer?.email ?? cart.email,
          firstName: customer?.firstName || def?.firstName || cart.firstName,
          lastName: customer?.lastName || def?.lastName || "",
          phone: customer?.phone || def?.phone || cart.phone,
          whatsappOptIn: customer?.whatsappOptIn ?? cart.whatsappOptIn,
          address: def ? addressFields(def) : null,
        }}
        summary={summary}
      />
    </div>
  );
}
