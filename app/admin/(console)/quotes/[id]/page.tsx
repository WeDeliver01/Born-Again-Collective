import { and, asc, eq, ne } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { OrderStatusBadge } from "@/admin/order-status";
import { getDb, schema } from "@/db/client";
import { availableQuantity } from "@/server/catalog/pricing";
import { QUOTE_STATUS_LABELS } from "@/server/quotes/service";
import { PROVINCES } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { buttonClass } from "@/ui/button";
import { Textarea } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import { quoteNotesAction, quoteStatusAction } from "../actions";
import { type BuilderProduct, QuoteBuilder } from "./quote-builder";

export const metadata: Metadata = { title: "Quote request" };

const T = schema;

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [q] = await db.select().from(T.quoteRequests).where(eq(T.quoteRequests.id, id));
  if (!q) notFound();
  const [order] = q.orderId ? await db.select().from(T.orders).where(eq(T.orders.id, q.orderId)) : [];
  const canSend = q.status !== "accepted" && (!order || order.status === "cancelled");
  let products: BuilderProduct[] = [];
  let shippingDefault = 0;
  if (canSend) {
    const rows = await db
      .select({ v: T.variants, p: T.products })
      .from(T.variants)
      .innerJoin(T.products, eq(T.products.id, T.variants.productId))
      .where(and(eq(T.variants.active, true), eq(T.products.status, "active"), ne(T.products.kind, "addon")))
      .orderBy(asc(T.products.title), asc(T.variants.position));
    products = rows.map(({ v, p }) => {
      const a = availableQuantity(v);
      return {
        variantId: v.id,
        label: v.title === "Default" ? p.title : `${p.title}, ${v.title}`,
        priceCents: v.priceCents,
        available: Number.isFinite(a) ? a : null,
      };
    });
    shippingDefault = (await getSetting(db, "shipping.fallback_rates")).courierGuyDefaultCents;
  }
  const [first, ...rest] = q.name.split(/\s+/);
  const statusButtons = (["declined", "closed", "new"] as const).filter(
    (s) => s !== q.status && q.status !== "accepted",
  );

  return (
    <>
      <PageHeader
        title={`${q.number}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={q.status === "new" ? "gold" : q.status === "accepted" ? "success" : "neutral"}>
              {QUOTE_STATUS_LABELS[q.status]}
            </Badge>
            Received {formatDateTime(q.createdAt)}
          </span>
        }
        action={
          <Link href="/admin/quotes" className={buttonClass("secondary")}>
            All quotes
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="What they asked for"
              description={q.neededBy ? `Needed by ${q.neededBy}` : undefined}
            />
            <ul className="divide-y divide-line text-sm">
              {q.items.map((i, n) => (
                <li key={`${i.description}-${n}`} className="flex justify-between gap-4 px-6 py-3">
                  <span>
                    {i.description}
                    {i.sizes ? <span className="block text-[12px] text-muted">Sizes: {i.sizes}</span> : null}
                  </span>
                  <span className="font-medium">{i.quantity}</span>
                </li>
              ))}
            </ul>
            {q.details ? (
              <p className="border-t border-line px-6 py-4 text-sm whitespace-pre-line text-ink-soft">
                {q.details}
              </p>
            ) : null}
          </Card>
          {order ? (
            <Card>
              <CardHeader title="Quote order" />
              <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 text-sm">
                <div>
                  <Link href={`/admin/orders/${order.id}`} className="font-medium underline">
                    {order.number}
                  </Link>{" "}
                  · {formatMoney(order.totalCents)}
                  <p className="text-[12px] text-muted">
                    {order.expiresAt && order.paymentStatus === "unpaid"
                      ? `Valid until ${formatDateTime(order.expiresAt)}`
                      : ""}
                  </p>
                </div>
                <OrderStatusBadge status={order.status} />
              </div>
            </Card>
          ) : null}
          {canSend ? (
            <Card>
              <CardHeader
                title={order ? "Send a new quote" : "Send a quote"}
                description="Set the price for each line. The customer is emailed a link to pay by card, BobPay or EFT. Stock on the quote is held until it expires."
              />
              <QuoteBuilder
                quoteId={q.id}
                products={products}
                requested={q.items.map((i) => ({
                  description: [i.description, i.sizes].filter(Boolean).join(", "),
                  quantity: i.quantity,
                }))}
                contact={{ firstName: first ?? "", lastName: rest.join(" "), phone: q.phone }}
                provinces={PROVINCES}
                defaultShippingCents={shippingDefault}
              />
            </Card>
          ) : null}
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Contact" />
            <div className="space-y-1 px-6 py-5 text-sm">
              <p className="font-medium">{q.name}</p>
              {q.organisation ? <p>{q.organisation}</p> : null}
              <p>
                <a
                  href={`mailto:${q.email}?subject=${encodeURIComponent(`Your quote ${q.number}`)}`}
                  className="underline"
                >
                  {q.email}
                </a>
              </p>
              <p>{q.phone}</p>
            </div>
          </Card>
          <Card>
            <CardHeader title="Internal notes" />
            <ActionForm action={quoteNotesAction.bind(null, q.id)} className="px-6 py-5" variant="secondary">
              <Textarea name="notes" rows={4} defaultValue={q.adminNotes} aria-label="Notes" />
            </ActionForm>
          </Card>
          {statusButtons.length ? (
            <Card>
              <CardHeader title="Status" />
              <div className="flex flex-wrap gap-3 px-6 py-5">
                {statusButtons.map((s) => (
                  <ActionForm
                    key={s}
                    action={quoteStatusAction.bind(null, q.id, s)}
                    submitLabel={s === "new" ? "Reopen" : s === "declined" ? "Mark declined" : "Close"}
                    variant="secondary"
                  />
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
