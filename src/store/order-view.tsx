import { and, asc, eq } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { DELIVERY_LABELS } from "@/server/orders/context";
import { getSetting } from "@/server/settings/service";
import { CARRIER_NAMES, SHIPMENT_STATUS_LABELS } from "@/server/shipping/shipments";
import { formatDateTime, formatMoney } from "@/ui/format";
import { LineDetails } from "./line-summary";

export const STATUS_TEXT: Record<string, { title: string; body: string }> = {
  pending_payment: { title: "Waiting for payment", body: "Complete your payment to confirm the order." },
  awaiting_eft: {
    title: "Waiting for your EFT",
    body: "Pay using the details below. We start as soon as it reflects.",
  },
  processing: { title: "Confirmed", body: "We are preparing your order." },
  ready_for_pickup: { title: "Ready to collect", body: "Your order is packed and waiting for you." },
  shipped: { title: "On its way", body: "Your order is with the courier." },
  delivered: { title: "Delivered", body: "Thank you for your order." },
  collected: { title: "Collected", body: "Thank you for your order." },
  cancelled: { title: "Cancelled", body: "This order was cancelled." },
};

type Order = typeof schema.orders.$inferSelect;

export async function OrderView({
  db,
  order,
  children,
}: {
  db: DbOrTx;
  order: Order;
  children?: React.ReactNode;
}) {
  const [lines, events, bank, pickup, shipments] = await Promise.all([
    db
      .select()
      .from(schema.orderLines)
      .where(eq(schema.orderLines.orderId, order.id))
      .orderBy(asc(schema.orderLines.position)),
    db
      .select()
      .from(schema.orderEvents)
      .where(and(eq(schema.orderEvents.orderId, order.id), eq(schema.orderEvents.visibleToCustomer, true)))
      .orderBy(asc(schema.orderEvents.createdAt)),
    getSetting(db, "store.eft_bank_details"),
    getSetting(db, "shipping.pickup"),
    db.select().from(schema.shipments).where(eq(schema.shipments.orderId, order.id)),
  ]);
  const s = STATUS_TEXT[order.status] ?? { title: order.status, body: "" };
  const top = lines.filter((l) => !l.parentLineId);
  return (
    <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-10">
        <section>
          <p className="text-[13px] font-medium tracking-[0.18em] text-gold-deep uppercase">{s.title}</p>
          <p className="mt-2 text-[16px] text-ink-soft">
            {order.status === "cancelled" && order.cancelReason ? order.cancelReason : s.body}
          </p>
          {children}
        </section>

        {order.status === "awaiting_eft" ? (
          <section className="rounded-[var(--radius-lg)] border border-gold p-6">
            <h2 className="mb-4 text-[17px] font-medium">Bank details</h2>
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-[15px]">
              <dt className="text-muted">Account holder</dt>
              <dd>{bank.accountHolder}</dd>
              <dt className="text-muted">Bank</dt>
              <dd>{bank.bank}</dd>
              <dt className="text-muted">Account number</dt>
              <dd className="font-mono">{bank.accountNumber}</dd>
              <dt className="text-muted">Branch code</dt>
              <dd className="font-mono">{bank.branchCode}</dd>
              <dt className="text-muted">Account type</dt>
              <dd>{bank.accountType}</dd>
              <dt className="text-muted">Reference</dt>
              <dd className="font-mono font-semibold">{order.number}</dd>
              <dt className="text-muted">Amount</dt>
              <dd className="font-semibold">{formatMoney(order.totalCents)}</dd>
            </dl>
            {order.expiresAt ? (
              <p className="mt-4 text-[13px] text-muted">
                Please pay before {formatDateTime(order.expiresAt)}, or the order is cancelled and the items
                released.
              </p>
            ) : null}
          </section>
        ) : null}

        {shipments.filter((x) => x.trackingReference && x.status !== "cancelled").length ? (
          <section>
            <h2 className="mb-3 text-[17px] font-medium">Tracking</h2>
            {shipments
              .filter((x) => x.trackingReference && x.status !== "cancelled")
              .map((x) => (
                <p key={x.id} className="text-[15px]">
                  {CARRIER_NAMES[x.provider] ?? x.serviceName}:{" "}
                  <span className="font-mono">{x.trackingReference}</span>{" "}
                  <span className="text-muted">· {SHIPMENT_STATUS_LABELS[x.status]}</span>{" "}
                  {x.trackingUrl && !x.trackingUrl.includes(`/orders/${order.number}`) ? (
                    <a href={x.trackingUrl} className="underline" target="_blank" rel="noreferrer">
                      Track parcel
                    </a>
                  ) : null}
                </p>
              ))}
          </section>
        ) : null}

        <section>
          <h2 className="mb-4 text-[17px] font-medium">Timeline</h2>
          <ol className="space-y-3 border-l border-line pl-5">
            {events.map((e) => (
              <li key={e.id} className="relative text-[14px]">
                <span className="absolute top-1.5 -left-[24.5px] h-2 w-2 rounded-full bg-gold" aria-hidden />
                <p>{e.message}</p>
                <p className="text-[12px] text-muted">{formatDateTime(e.createdAt)}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <aside className="h-fit space-y-5 rounded-[var(--radius-lg)] bg-mist p-6">
        <ul className="space-y-4">
          {top.map((l) => {
            const kids = lines.filter((k) => k.parentLineId === l.id);
            return (
              <li key={l.id} className="flex justify-between gap-3 text-[14px]">
                <div>
                  <p className="font-medium">
                    {l.productTitle} × {l.quantity}
                  </p>
                  <LineDetails variantTitle={l.variantTitle} personalisation={l.personalisation} />
                  {kids.map((k) => (
                    <p key={k.id} className="text-[13px] text-muted">
                      + {k.productTitle} × {k.quantity}
                    </p>
                  ))}
                </div>
                <p>{formatMoney(l.lineTotalCents + kids.reduce((s2, k) => s2 + k.lineTotalCents, 0))}</p>
              </li>
            );
          })}
        </ul>
        <dl className="space-y-2 border-t border-line pt-4 text-[14px]">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd>{formatMoney(order.subtotalCents)}</dd>
          </div>
          {order.discountCents ? (
            <div className="flex justify-between">
              <dt className="text-muted">Discount {order.couponCode}</dt>
              <dd>−{formatMoney(order.discountCents)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted">
              {order.delivery ? DELIVERY_LABELS[order.delivery.method] : "Delivery"}
            </dt>
            <dd>{order.shippingCents ? formatMoney(order.shippingCents) : "Free"}</dd>
          </div>
          <div className="flex justify-between border-t border-line pt-3 text-[16px] font-medium">
            <dt>Total</dt>
            <dd>{formatMoney(order.totalCents)}</dd>
          </div>
          {order.taxCents ? (
            <p className="text-right text-[12px] text-muted">Includes VAT of {formatMoney(order.taxCents)}</p>
          ) : null}
          {order.refundedCents ? (
            <div className="flex justify-between text-success">
              <dt>Refunded</dt>
              <dd>{formatMoney(order.refundedCents)}</dd>
            </div>
          ) : null}
        </dl>
        <div className="border-t border-line pt-4 text-[14px]">
          <p className="mb-1 font-medium">
            {order.delivery?.method === "pickup" ? "Collection" : "Delivery to"}
          </p>
          {order.delivery?.method === "pickup" ? (
            <p className="whitespace-pre-line text-ink-soft">
              {pickup.address}
              {pickup.hours ? `\n${pickup.hours}` : ""}
            </p>
          ) : order.delivery?.locker ? (
            <p className="text-ink-soft">
              {order.delivery.locker.name}
              <br />
              {order.delivery.locker.address}
            </p>
          ) : order.shippingAddress ? (
            <p className="text-ink-soft">
              {order.shippingAddress.firstName} {order.shippingAddress.lastName}
              <br />
              {order.shippingAddress.line1}
              {order.shippingAddress.line2 ? `, ${order.shippingAddress.line2}` : ""}
              <br />
              {[order.shippingAddress.suburb, order.shippingAddress.city].filter(Boolean).join(", ")}
              <br />
              {order.shippingAddress.province} {order.shippingAddress.postalCode}
            </p>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
