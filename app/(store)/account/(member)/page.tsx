import { asc, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { customerOrders } from "@/server/customers/service";
import { requireCustomer } from "@/server/customers/session";
import { orderPath } from "@/server/orders/context";
import { ReorderButton } from "@/store/account/reorder-button";
import { STATUS_TEXT } from "@/store/order-view";
import { formatDateTime, formatMoney } from "@/ui/format";
import { mediaSrc } from "@/ui/media";

export const metadata: Metadata = { title: "Your orders", robots: { index: false } };

export default async function AccountOrders() {
  const c = await requireCustomer("/account");
  const db = getDb();
  const orders = await customerOrders(db, c.id);
  const lines = orders.length
    ? await db
        .select({
          orderId: schema.orderLines.orderId,
          title: schema.orderLines.productTitle,
          variant: schema.orderLines.variantTitle,
          quantity: schema.orderLines.quantity,
          imageId: schema.media.id,
          widths: schema.media.widths,
          parent: schema.orderLines.parentLineId,
        })
        .from(schema.orderLines)
        .leftJoin(schema.media, eq(schema.media.id, schema.orderLines.imageMediaId))
        .where(
          inArray(
            schema.orderLines.orderId,
            orders.map((o) => o.id),
          ),
        )
        .orderBy(asc(schema.orderLines.position))
    : [];

  if (!orders.length) {
    return (
      <div className="rounded-[var(--radius-lg)] bg-mist px-8 py-14 text-center">
        <p className="font-display text-2xl">No orders yet</p>
        <p className="mt-2 text-[15px] text-ink-soft">
          When you place an order with {c.email} it appears here.
        </p>
        <Link
          href="/shop"
          className="mt-6 inline-flex h-11 items-center rounded-full bg-ink px-6 text-[14px] font-medium text-paper"
        >
          Shop the collection
        </Link>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-line border-y border-line">
      {orders.map((o) => {
        const items = lines.filter((l) => l.orderId === o.id && !l.parent);
        const status = STATUS_TEXT[o.status];
        return (
          <li
            key={o.id}
            className="grid grid-cols-1 gap-5 py-7 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
          >
            <div className="flex gap-5">
              <div className="flex -space-x-3">
                {items.slice(0, 3).map((l, i) => (
                  <div
                    key={`${l.title}-${i}`}
                    className="h-20 w-16 overflow-hidden rounded-[var(--radius-sm)] border-2 border-paper bg-mist"
                  >
                    {l.imageId && l.widths ? (
                      // biome-ignore lint/performance/noImgElement: thumbnail served pre-sized
                      <img
                        src={mediaSrc({ id: l.imageId, widths: l.widths }, 320)}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="min-w-0">
                <p className="text-[12px] font-medium tracking-[0.16em] text-gold-deep uppercase">
                  {status?.title ?? o.status}
                </p>
                <p className="mt-1 text-[16px] font-medium">
                  {o.number} · {formatMoney(o.totalCents)}
                </p>
                <p className="text-[13px] text-muted">{formatDateTime(o.createdAt)}</p>
                <p className="mt-1 truncate text-[14px] text-ink-soft">
                  {items
                    .map((l) => `${l.title}${l.variant ? `, ${l.variant}` : ""} × ${l.quantity}`)
                    .join(" · ")}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:justify-end">
              <Link
                href={orderPath(o)}
                className="inline-flex h-11 items-center rounded-full border border-line px-5 text-[14px] hover:border-ink"
              >
                {["shipped", "processing", "ready_for_pickup"].includes(o.status)
                  ? "Track order"
                  : "View order"}
              </Link>
              {o.status !== "pending_payment" && o.status !== "awaiting_eft" ? (
                <ReorderButton orderId={o.id} />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
