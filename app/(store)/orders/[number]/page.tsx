import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { orderByToken } from "@/server/orders/create";
import { availablePaymentMethods, PAYMENT_LABELS } from "@/server/payments/methods";
import { OrderView } from "@/store/order-view";
import { QuotePay } from "@/store/quote-pay";
import { RetryPayment } from "@/store/retry-payment";
import { buttonClass } from "@/ui/button";
import { formatDateTime } from "@/ui/format";
import { LiveRefresh } from "@/ui/live-refresh";

const PAY_DETAIL: Record<string, string> = {
  yoco: "Visa, Mastercard, Apple Pay and Google Pay, through Yoco.",
  bobpay: "Instant EFT, card, Capitec Pay, SnapScan and more, through BobPay.",
  eft: "Pay into our bank account using your order number as the reference.",
};

export const metadata: Metadata = { title: "Your order", robots: { index: false, follow: false } };

type Props = { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string; payment?: string }> };

export default async function OrderPage({ params, searchParams }: Props) {
  const [{ number }, { t, payment }] = await Promise.all([params, searchParams]);
  if (!t) notFound();
  const db = getDb();
  const order = await orderByToken(db, number, t);
  if (!order) notFound();
  return (
    <div className="mx-auto max-w-6xl px-5 pt-14 sm:px-8">
      <p className="text-[14px] text-muted">Order {order.number}</p>
      <h1 className="mt-1 mb-10 font-display text-4xl font-medium sm:text-5xl">
        {order.paymentStatus === "paid" ? `Thank you, ${order.firstName}` : `Hi ${order.firstName}`}
      </h1>
      {["pending_payment", "awaiting_eft"].includes(order.status) ? (
        <LiveRefresh
          url={`/api/orders/${encodeURIComponent(order.number)}/status?t=${encodeURIComponent(t)}`}
          version={`${order.status}:${order.paymentStatus}:${order.updatedAt.getTime()}`}
          fastForMs={payment === "success" ? 2 * 60_000 : 0}
        />
      ) : null}
      <OrderView db={db} order={order}>
        {payment === "cancelled" && order.status === "pending_payment" ? (
          <p className="mt-3 text-[14px] text-danger">The payment was not completed.</p>
        ) : null}
        {payment === "success" && order.paymentStatus === "unpaid" ? (
          <p className="mt-3 text-[14px] text-ink-soft">
            We are waiting for the payment provider to confirm. This page updates by itself as soon as it
            does.
          </p>
        ) : null}
        {order.status === "pending_payment" && order.source === "quote" ? (
          <QuotePay
            number={order.number}
            token={t}
            methods={(await availablePaymentMethods(db)).map((m) => ({
              method: m,
              label: PAYMENT_LABELS[m],
              detail: PAY_DETAIL[m] ?? "",
            }))}
            validUntil={order.expiresAt ? formatDateTime(order.expiresAt) : null}
          />
        ) : order.status === "pending_payment" && order.paymentMethod && order.paymentMethod !== "eft" ? (
          <RetryPayment number={order.number} token={t} />
        ) : null}
        {["shipped", "delivered", "collected"].includes(order.status) ? (
          <div className="mt-6 rounded-[var(--radius-lg)] border border-line p-5">
            <p className="font-medium">How was your order?</p>
            <p className="mt-1 text-[14px] text-muted">
              A short review helps others choose, and helps us improve.
            </p>
            <Link
              href={`/orders/${order.number}/review?t=${t}`}
              className={buttonClass("secondary", "md", "mt-4")}
            >
              Write a review
            </Link>
          </div>
        ) : null}
      </OrderView>
    </div>
  );
}
