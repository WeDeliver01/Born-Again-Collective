import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { OrderStatusBadge, PaymentBadge } from "@/admin/order-status";
import { getDb, schema } from "@/db/client";
import { DELIVERY_LABELS, orderUrl } from "@/server/orders/context";
import { PAYMENT_LABELS } from "@/server/payments/methods";
import "@/server/payments/register";
import { canRefundThroughGateway } from "@/server/payments/refunds";
import { centsToRands } from "@/server/settings/fields";
import { LineDetails } from "@/store/line-summary";
import { Field, Input, Select, Textarea } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { mediaSrc } from "@/ui/media";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import {
  addNoteAction,
  cancelOrderAction,
  confirmEftAction,
  confirmRefundAction,
  refundAction,
  resendEmailAction,
  setStatusAction,
} from "../actions";

export const metadata: Metadata = { title: "Order" };

const T = schema;

export default async function OrderDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [o] = await db.select().from(T.orders).where(eq(T.orders.id, id));
  if (!o) notFound();
  const lines = await db
    .select()
    .from(T.orderLines)
    .where(eq(T.orderLines.orderId, id))
    .orderBy(asc(T.orderLines.position));
  const mediaIds = lines.map((l) => l.imageMediaId).filter((m): m is string => Boolean(m));
  const [events, payments, emails, media, customer, refunds] = await Promise.all([
    db
      .select()
      .from(T.orderEvents)
      .where(eq(T.orderEvents.orderId, id))
      .orderBy(desc(T.orderEvents.createdAt)),
    db.select().from(T.payments).where(eq(T.payments.orderId, id)).orderBy(asc(T.payments.createdAt)),
    db
      .select()
      .from(T.notificationsLog)
      .where(and(eq(T.notificationsLog.relatedType, "order"), eq(T.notificationsLog.relatedId, id)))
      .orderBy(desc(T.notificationsLog.createdAt)),
    mediaIds.length ? db.select().from(T.media).where(inArray(T.media.id, mediaIds)) : Promise.resolve([]),
    o.customerId
      ? db.select().from(T.customers).where(eq(T.customers.id, o.customerId))
      : Promise.resolve([]),
    db.select().from(T.refunds).where(eq(T.refunds.orderId, id)).orderBy(desc(T.refunds.createdAt)),
  ]);
  const pendingRefundCents = refunds
    .filter((r) => r.status === "pending")
    .reduce((s, r) => s + r.amountCents, 0);
  const refundable = Math.max(0, o.totalCents - o.refundedCents - pendingRefundCents);
  const gatewayRefunds = canRefundThroughGateway(o.paymentMethod);
  const top = lines.filter((l) => !l.parentLineId);
  const paid = o.paymentStatus !== "unpaid";
  const leadDays = Math.max(0, ...lines.map((l) => l.leadTimeDays));
  const nextSteps: { status: string; label: string }[] =
    o.status === "processing"
      ? o.delivery?.method === "pickup"
        ? [{ status: "ready_for_pickup", label: "Mark ready to collect" }]
        : [{ status: "shipped", label: "Mark shipped without booking a courier" }]
      : o.status === "ready_for_pickup"
        ? [{ status: "collected", label: "Mark collected" }]
        : o.status === "shipped"
          ? [{ status: "delivered", label: "Mark delivered" }]
          : [];

  return (
    <>
      <PageHeader
        title={o.number}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <OrderStatusBadge status={o.status} /> <PaymentBadge status={o.paymentStatus} /> Placed{" "}
            {formatDateTime(o.createdAt)}
          </span>
        }
        action={
          <a
            href={`/admin/orders/${o.id}/packing-slip`}
            target="_blank"
            rel="noreferrer"
            className="text-sm underline"
          >
            Packing slip
          </a>
        }
      />
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Items"
              description={
                leadDays ? `Includes made-to-order items, about ${leadDays} days to make.` : undefined
              }
            />
            <DataTable head={["", "Item", "Qty", "Price", "Total"]}>
              {top.flatMap((l) => {
                const img = media.find((m) => m.id === l.imageMediaId);
                const kids = lines.filter((k) => k.parentLineId === l.id);
                return [
                  <tr key={l.id}>
                    <Td className="w-16">
                      {img ? (
                        // biome-ignore lint/performance/noImgElement: thumbnail
                        <img
                          src={mediaSrc(img, 320)}
                          alt=""
                          className="h-14 w-12 rounded-[var(--radius-sm)] object-cover"
                        />
                      ) : null}
                    </Td>
                    <Td>
                      <p className="font-medium">{l.productTitle}</p>
                      <p className="font-mono text-[11px] text-muted">{l.sku}</p>
                      <LineDetails variantTitle={l.variantTitle} personalisation={l.personalisation} />
                      {l.personalisation.baptism ? <Badge tone="gold">Personalised</Badge> : null}
                    </Td>
                    <Td>{l.quantity}</Td>
                    <Td className="whitespace-nowrap">
                      {formatMoney(l.unitPriceCents)}
                      {l.unitPriceCents < l.listUnitPriceCents ? (
                        <div className="text-[12px] text-muted line-through">
                          {formatMoney(l.listUnitPriceCents)}
                        </div>
                      ) : null}
                    </Td>
                    <Td className="text-right whitespace-nowrap">{formatMoney(l.lineTotalCents)}</Td>
                  </tr>,
                  ...kids.map((k) => (
                    <tr key={k.id} className="text-[13px] text-ink-soft">
                      <Td />
                      <Td>+ {k.productTitle} (add-on)</Td>
                      <Td>{k.quantity}</Td>
                      <Td>{formatMoney(k.unitPriceCents)}</Td>
                      <Td className="text-right">{formatMoney(k.lineTotalCents)}</Td>
                    </tr>
                  )),
                ];
              })}
            </DataTable>
            <dl className="ml-auto max-w-xs space-y-1.5 px-6 py-5 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Subtotal</dt>
                <dd>{formatMoney(o.subtotalCents)}</dd>
              </div>
              {o.discountCents ? (
                <div className="flex justify-between">
                  <dt className="text-muted">Discount {o.couponCode}</dt>
                  <dd>−{formatMoney(o.discountCents)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between">
                <dt className="text-muted">Delivery</dt>
                <dd>{formatMoney(o.shippingCents)}</dd>
              </div>
              <div className="flex justify-between border-t border-line pt-2 font-medium">
                <dt>Total</dt>
                <dd>{formatMoney(o.totalCents)}</dd>
              </div>
              {o.taxCents ? (
                <div className="flex justify-between text-muted">
                  <dt>Includes VAT</dt>
                  <dd>{formatMoney(o.taxCents)}</dd>
                </div>
              ) : null}
              {o.refundedCents ? (
                <div className="flex justify-between text-danger">
                  <dt>Refunded</dt>
                  <dd>−{formatMoney(o.refundedCents)}</dd>
                </div>
              ) : null}
            </dl>
          </Card>

          {o.status === "awaiting_eft" ? (
            <Card className="border-gold">
              <CardHeader
                title="Confirm EFT payment"
                description={`Check your bank for ${formatMoney(o.totalCents)} with reference ${o.number}. Confirming releases the order for fulfilment and emails the customer.`}
              />
              <div className="px-6 py-6">
                <ActionForm
                  action={confirmEftAction.bind(null, o.id)}
                  submitLabel="Confirm payment received"
                  variant="gold"
                  className="grid gap-4 sm:grid-cols-2"
                >
                  <Field label="Amount received (R)" htmlFor="amount">
                    <Input
                      id="amount"
                      name="amount"
                      defaultValue={centsToRands(o.totalCents)}
                      inputMode="decimal"
                    />
                  </Field>
                  <Field label="Bank reference (optional)" htmlFor="reference">
                    <Input id="reference" name="reference" placeholder="From your statement" />
                  </Field>
                </ActionForm>
              </div>
            </Card>
          ) : null}

          {paid && nextSteps.length && o.status !== "cancelled" ? (
            <Card>
              <CardHeader title="Fulfilment" />
              <div className="flex flex-wrap gap-3 px-6 py-6">
                {nextSteps.map((s) => (
                  <ActionForm
                    key={s.status}
                    action={setStatusAction.bind(null, o.id, s.status)}
                    submitLabel={s.label}
                    variant="secondary"
                  />
                ))}
              </div>
            </Card>
          ) : null}

          {paid && (refundable > 0 || refunds.length) ? (
            <Card>
              <CardHeader
                title="Refunds"
                description={
                  gatewayRefunds
                    ? "Card refunds go back through Yoco. If Yoco refuses, send the money by hand and record a manual refund."
                    : "BobPay and EFT refunds are sent by hand from your BobPay dashboard or bank. Record them here once sent."
                }
              />
              {refunds.length ? (
                <ul className="divide-y divide-line border-b border-line text-sm">
                  {refunds.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3">
                      <div>
                        <p className="font-medium">
                          {formatMoney(r.amountCents)}{" "}
                          <span className="font-normal text-muted">
                            {r.method === "gateway" ? "through the gateway" : "manual"} ·{" "}
                            {formatDateTime(r.createdAt)}
                          </span>
                        </p>
                        <p className="text-[13px] text-ink-soft">{r.reason}</p>
                        {r.manualReference || r.providerRef ? (
                          <p className="font-mono text-[11px] text-muted">
                            {r.manualReference ?? r.providerRef}
                          </p>
                        ) : null}
                        {r.error ? <p className="text-[12px] text-danger">{r.error}</p> : null}
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge
                          tone={
                            r.status === "succeeded"
                              ? "success"
                              : r.status === "failed"
                                ? "danger"
                                : "warning"
                          }
                        >
                          {r.status}
                        </Badge>
                        {r.status === "pending" ? (
                          <ActionForm
                            action={confirmRefundAction.bind(null, o.id, r.id)}
                            submitLabel="Mark completed"
                            variant="secondary"
                            confirm="Only do this if the gateway's dashboard shows the refund as paid. Continue?"
                          />
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
              {refundable > 0 ? (
                <div className="px-6 py-6">
                  <ActionForm
                    action={refundAction.bind(null, o.id)}
                    submitLabel="Refund"
                    variant="danger"
                    confirm="Send this refund? This cannot be undone."
                  >
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label={`Amount (R), up to ${formatMoney(refundable)}`} htmlFor="refund-amount">
                        <Input
                          id="refund-amount"
                          name="amount"
                          defaultValue={centsToRands(refundable)}
                          inputMode="decimal"
                        />
                      </Field>
                      <Field label="How" htmlFor="refund-method">
                        <Select
                          id="refund-method"
                          name="method"
                          defaultValue={gatewayRefunds ? "gateway" : "manual"}
                        >
                          {gatewayRefunds ? <option value="gateway">Through Yoco</option> : null}
                          <option value="manual">I sent it by hand</option>
                        </Select>
                      </Field>
                      <Field label="Reason (the customer does not see this)" htmlFor="refund-reason">
                        <Input id="refund-reason" name="reason" placeholder="Faulty print, size exchange" />
                      </Field>
                      <Field label="Reference, for a manual refund" htmlFor="refund-ref">
                        <Input
                          id="refund-ref"
                          name="manualReference"
                          placeholder="Bank or BobPay reference"
                        />
                      </Field>
                    </div>
                    <fieldset className="space-y-2">
                      <legend className="mb-1 text-[13px] text-muted">
                        Items coming back (optional, used for stock and reports)
                      </legend>
                      {lines
                        .filter((l) => l.quantity - l.refundedQuantity > 0)
                        .map((l) => (
                          <label
                            key={l.id}
                            htmlFor={`refund-line-${l.id}`}
                            className="flex items-center gap-3 text-sm"
                          >
                            <Input
                              id={`refund-line-${l.id}`}
                              type="number"
                              name={`line:${l.id}`}
                              min={0}
                              max={l.quantity - l.refundedQuantity}
                              defaultValue={0}
                              className="h-9 w-20"
                            />
                            <span>
                              {l.parentLineId ? "+ " : ""}
                              {l.productTitle}
                              {l.variantTitle && l.variantTitle !== "Default" ? `, ${l.variantTitle}` : ""}{" "}
                              <span className="text-muted">(of {l.quantity - l.refundedQuantity})</span>
                            </span>
                          </label>
                        ))}
                    </fieldset>
                    <div className="flex flex-wrap gap-5 text-sm">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" name="restock" className="accent-ink" /> Put those items back
                        in stock
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" name="notify" defaultChecked className="accent-ink" /> Email
                        the customer
                      </label>
                    </div>
                  </ActionForm>
                </div>
              ) : null}
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Timeline" />
            <div className="space-y-5 px-6 py-6">
              <ActionForm action={addNoteAction.bind(null, o.id)} submitLabel="Add note" variant="secondary">
                <Textarea name="note" rows={2} placeholder="Private note for your team" aria-label="Note" />
              </ActionForm>
              <ol className="space-y-3 border-l border-line pl-5">
                {events.map((e) => (
                  <li key={e.id} className="relative text-sm">
                    <span
                      className={`absolute top-1.5 -left-[24.5px] h-2 w-2 rounded-full ${e.type === "note" ? "bg-ink" : "bg-gold"}`}
                      aria-hidden
                    />
                    <p className={e.type === "note" ? "whitespace-pre-line" : undefined}>{e.message}</p>
                    <p className="text-[12px] text-muted">
                      {formatDateTime(e.createdAt)}
                      {e.actorEmail ? ` · ${e.actorEmail}` : ""}
                      {e.visibleToCustomer ? " · customer can see" : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Customer" />
            <div className="space-y-1 px-6 py-5 text-sm">
              <p className="font-medium">
                {o.firstName} {o.lastName}
              </p>
              <p>
                <a href={`mailto:${o.email}`} className="underline">
                  {o.email}
                </a>
              </p>
              <p>{o.phone}</p>
              {customer[0] ? (
                <p className="pt-2">
                  <Link href={`/admin/customers/${customer[0].id}`} className="underline">
                    {customer[0].orderCount} paid {customer[0].orderCount === 1 ? "order" : "orders"}
                  </Link>
                  {customer[0].whatsappOptIn ? (
                    <span className="ml-2 text-muted">WhatsApp opted in</span>
                  ) : null}
                </p>
              ) : null}
              {o.customerNote ? (
                <p className="mt-3 rounded-[var(--radius-sm)] bg-mist p-3 whitespace-pre-line">
                  “{o.customerNote}”
                </p>
              ) : null}
            </div>
          </Card>
          <Card>
            <CardHeader title="Delivery" />
            <div className="space-y-1 px-6 py-5 text-sm">
              <p className="font-medium">
                {o.delivery ? DELIVERY_LABELS[o.delivery.method] : "None"}{" "}
                {o.delivery?.fallback ? <Badge tone="warning">flat rate</Badge> : null}
              </p>
              <p className="text-muted">
                {o.delivery?.serviceName} · {formatMoney(o.shippingCents)}
              </p>
              {o.delivery?.locker ? (
                <p>
                  {o.delivery.locker.name}
                  <br />
                  {o.delivery.locker.address}
                </p>
              ) : null}
              {o.shippingAddress ? (
                <p className="pt-2">
                  {o.shippingAddress.line1}
                  {o.shippingAddress.line2 ? <>, {o.shippingAddress.line2}</> : null}
                  <br />
                  {[o.shippingAddress.suburb, o.shippingAddress.city].filter(Boolean).join(", ")}
                  <br />
                  {o.shippingAddress.province} {o.shippingAddress.postalCode}
                </p>
              ) : null}
            </div>
          </Card>
          <Card>
            <CardHeader title="Payment" />
            <div className="space-y-3 px-6 py-5 text-sm">
              <p>{o.paymentMethod ? PAYMENT_LABELS[o.paymentMethod] : ""}</p>
              {payments.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border-t border-line pt-2">
                  <span>
                    {p.provider.toUpperCase()} {formatMoney(p.amountCents)}
                    {p.providerRef ? (
                      <span className="block font-mono text-[11px] text-muted">{p.providerRef}</span>
                    ) : null}
                  </span>
                  <Badge
                    tone={p.status === "succeeded" ? "success" : p.status === "failed" ? "danger" : "neutral"}
                  >
                    {p.status}
                  </Badge>
                </div>
              ))}
              {o.expiresAt && !paid ? (
                <p className="text-[12px] text-muted">
                  Cancels automatically at {formatDateTime(o.expiresAt)} if unpaid.
                </p>
              ) : null}
            </div>
          </Card>
          <Card>
            <CardHeader title="Emails" />
            <div className="space-y-3 px-6 py-5 text-sm">
              {emails.length ? (
                <ul className="space-y-1.5">
                  {emails.map((e) => (
                    <li key={e.id} className="flex justify-between gap-2">
                      <span>{e.subject}</span>
                      <Badge
                        tone={e.status === "sent" ? "success" : e.status === "failed" ? "danger" : "neutral"}
                      >
                        {e.status}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted">None sent yet.</p>
              )}
              <ActionForm
                action={resendEmailAction.bind(null, o.id)}
                submitLabel="Send"
                variant="secondary"
                className="flex gap-2 space-y-0"
              >
                <Select name="template" aria-label="Email to send" className="h-9">
                  {o.paymentMethod === "eft" ? (
                    <option value="order_received_eft">Payment details</option>
                  ) : null}
                  {paid ? <option value="order_confirmed">Order confirmation</option> : null}
                  {o.status === "ready_for_pickup" ? (
                    <option value="order_ready_for_pickup">Ready to collect</option>
                  ) : null}
                  {o.status === "shipped" ? <option value="order_shipped">Shipped</option> : null}
                </Select>
              </ActionForm>
              <p className="text-[12px] text-muted">
                Customer link:{" "}
                <a href={orderUrl(o)} target="_blank" rel="noreferrer" className="underline">
                  order page
                </a>
              </p>
            </div>
          </Card>
          {o.status !== "cancelled" && !["shipped", "delivered", "collected"].includes(o.status) ? (
            <Card>
              <CardHeader
                title="Cancel order"
                description={
                  paid
                    ? "Cancelling does not refund. Refund the payment separately."
                    : "Releases the held stock."
                }
              />
              <div className="px-6 py-5">
                <ActionForm
                  action={cancelOrderAction.bind(null, o.id)}
                  submitLabel="Cancel order"
                  variant="danger"
                  confirm="Cancel this order?"
                >
                  <Input name="reason" placeholder="Reason, shown to the customer" aria-label="Reason" />
                  {paid ? (
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="restock" defaultChecked className="accent-ink" /> Put items
                      back in stock
                    </label>
                  ) : null}
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="notify" defaultChecked className="accent-ink" /> Email the
                    customer
                  </label>
                </ActionForm>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
