import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db/client";
import { readCartId } from "@/server/cart/cookie";
import { loadCart } from "@/server/cart/service";
import { CouponForm, LineQuantity } from "@/store/cart-controls";
import { LineDetails } from "@/store/line-summary";
import { buttonClass } from "@/ui/button";
import { formatMoney } from "@/ui/format";
import { mediaSrc } from "@/ui/media";

export const metadata: Metadata = { title: "Your bag", robots: { index: false } };

export default async function CartPage() {
  const id = await readCartId();
  const cart = id ? await loadCart(getDb(), id) : null;
  if (!cart || cart.lines.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-5 py-32 text-center">
        <h1 className="font-display text-4xl font-medium">Your bag is empty</h1>
        <p className="mt-4 text-muted">Find something you love.</p>
        <Link href="/shop" className={buttonClass("primary", "lg", "mt-10")}>
          Shop the collection
        </Link>
      </div>
    );
  }
  const top = cart.lines.filter((l) => !l.parentId);
  const net = cart.totals.subtotalCents - cart.totals.discountCents;
  const belowMinimum = cart.minimumOrderCents > 0 && net < cart.minimumOrderCents;
  return (
    <div className="mx-auto max-w-6xl px-5 pt-14 sm:px-8">
      <h1 className="mb-10 font-display text-4xl font-medium sm:text-5xl">Your bag</h1>
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_360px]">
        <ul className="divide-y divide-line border-y border-line">
          {top.map((l) => {
            const children = cart.lines.filter((c) => c.parentId === l.id);
            const lineTotal = l.lineTotalCents + children.reduce((s, c) => s + c.lineTotalCents, 0);
            return (
              <li key={l.id} className="flex gap-4 py-6 sm:gap-5">
                {/* Same destination as the title link beside it, so it is skipped by keyboard and screen readers. */}
                <Link
                  href={`/products/${l.productSlug}`}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="h-28 w-20 shrink-0 overflow-hidden rounded-[var(--radius-md)] bg-mist sm:h-32 sm:w-24"
                >
                  {l.image ? (
                    // biome-ignore lint/performance/noImgElement: served pre-sized from /media
                    <img src={mediaSrc(l.image, 320)} alt="" className="h-full w-full object-cover" />
                  ) : null}
                </Link>
                <div className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="flex justify-between gap-4">
                    <div>
                      <Link
                        href={`/products/${l.productSlug}`}
                        className="text-[16px] font-medium hover:underline"
                      >
                        {l.productTitle}
                      </Link>
                      <LineDetails variantTitle={l.variantTitle} personalisation={l.personalisation} />
                      {children.length ? (
                        <ul className="mt-1 text-[13px] text-muted">
                          {children.map((c) => (
                            <li key={c.id}>
                              + {c.productTitle}
                              {c.variantTitle ? `, ${c.variantTitle}` : ""} × {c.quantity} per box (
                              {formatMoney(c.unitPriceCents)} each)
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <div className="text-right text-[15px]">
                      {formatMoney(lineTotal)}
                      {l.unitPriceCents < l.listUnitPriceCents ? (
                        <p className="text-[12px] text-success">
                          Group price {formatMoney(l.unitPriceCents)} each
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {l.stock.tone === "lead" ? (
                    <p className="text-[13px] text-ink-soft">{l.stock.text}</p>
                  ) : null}
                  {[l, ...children].map((x) =>
                    x.problem ? (
                      <p key={x.id} className="text-[13px] text-danger">
                        {x.productTitle}: {x.problem}
                      </p>
                    ) : null,
                  )}
                  <LineQuantity lineId={l.id} quantity={l.quantity} max={500} />
                </div>
              </li>
            );
          })}
        </ul>

        <aside className="h-fit space-y-5 rounded-[var(--radius-lg)] bg-mist p-6 lg:sticky lg:top-24">
          <h2 className="text-[17px] font-medium">Summary</h2>
          <CouponForm applied={cart.coupon} />
          <dl className="space-y-2 border-t border-line pt-5 text-[14px]">
            <div className="flex justify-between">
              <dt className="text-muted">Subtotal</dt>
              <dd>{formatMoney(cart.totals.subtotalCents)}</dd>
            </div>
            {cart.totals.discountCents ? (
              <div className="flex justify-between text-success">
                <dt>Discount</dt>
                <dd>−{formatMoney(cart.totals.discountCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between">
              <dt className="text-muted">Delivery</dt>
              <dd className="text-muted">
                {cart.coupon?.ok && cart.coupon.freeShipping ? "Free" : "At checkout"}
              </dd>
            </div>
            <div className="flex justify-between border-t border-line pt-3 text-[16px] font-medium">
              <dt>Total</dt>
              <dd>{formatMoney(net)}</dd>
            </div>
          </dl>
          {cart.freeShipping.enabled && cart.freeShipping.remainingCents > 0 ? (
            <div className="text-[13px]">
              <p>
                Spend <span className="font-medium">{formatMoney(cart.freeShipping.remainingCents)}</span>{" "}
                more for free delivery.
              </p>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-line">
                <div
                  className="h-full bg-gold"
                  style={{
                    width: `${Math.min(100, Math.round((net / cart.freeShipping.thresholdCents) * 100))}%`,
                  }}
                />
              </div>
            </div>
          ) : cart.freeShipping.enabled ? (
            <p className="text-[13px] text-success">You qualify for free delivery.</p>
          ) : null}
          {belowMinimum ? (
            <p className="text-[13px] text-danger">
              The minimum order is {formatMoney(cart.minimumOrderCents)}.
            </p>
          ) : null}
          {cart.hasProblems || belowMinimum ? (
            <span
              className={buttonClass("primary", "lg", "w-full opacity-40 pointer-events-none")}
              aria-disabled
            >
              Checkout
            </span>
          ) : (
            <Link href="/checkout" className={buttonClass("primary", "lg", "w-full")}>
              Checkout
            </Link>
          )}
          <p className="text-center text-[12px] text-muted">Secure checkout</p>
        </aside>
      </div>
    </div>
  );
}
