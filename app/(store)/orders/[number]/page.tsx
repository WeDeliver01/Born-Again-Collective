import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { orderByToken } from "@/server/orders/create";
import { OrderView } from "@/store/order-view";
import { RetryPayment } from "@/store/retry-payment";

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
      <OrderView db={db} order={order}>
        {payment === "cancelled" && order.status === "pending_payment" ? (
          <p className="mt-3 text-[14px] text-danger">The payment was not completed.</p>
        ) : null}
        {payment === "success" && order.paymentStatus === "unpaid" ? (
          <p className="mt-3 text-[14px] text-ink-soft">
            We are waiting for the payment provider to confirm. This page updates when you refresh it.
          </p>
        ) : null}
        {order.status === "pending_payment" && order.paymentMethod !== "eft" ? (
          <RetryPayment number={order.number} token={t} />
        ) : null}
      </OrderView>
    </div>
  );
}
