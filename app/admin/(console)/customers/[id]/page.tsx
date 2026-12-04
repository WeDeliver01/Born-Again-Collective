import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { OrderStatusBadge, PaymentBadge } from "@/admin/order-status";
import { SensitiveButton } from "@/admin/sensitive-button";
import { getDb, schema } from "@/db/client";
import { OPEN_ORDER_STATUSES } from "@/server/customers/privacy";
import { listAddresses } from "@/server/customers/service";
import { buttonClass } from "@/ui/button";
import { Field, Input, Textarea, Toggle } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import { eraseCustomerAction, saveCustomerAction, saveNotesAction } from "../actions";

export const metadata: Metadata = { title: "Customer" };

const T = schema;
const UUID = /^[0-9a-f-]{36}$/;

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const db = getDb();
  const [c] = await db.select().from(T.customers).where(eq(T.customers.id, id));
  if (!c) notFound();
  const [orders, addresses, wishlist, consents] = await Promise.all([
    db
      .select()
      .from(T.orders)
      .where(eq(T.orders.customerId, id))
      .orderBy(desc(T.orders.createdAt))
      .limit(200),
    listAddresses(db, id),
    db
      .select({ id: T.products.id, title: T.products.title, at: T.wishlistItems.createdAt })
      .from(T.wishlistItems)
      .innerJoin(T.products, eq(T.products.id, T.wishlistItems.productId))
      .where(eq(T.wishlistItems.customerId, id))
      .orderBy(desc(T.wishlistItems.createdAt)),
    db
      .select()
      .from(T.consents)
      .where(eq(T.consents.customerId, id))
      .orderBy(desc(T.consents.createdAt))
      .limit(50),
  ]);
  const open = orders.filter((o) => OPEN_ORDER_STATUSES.includes(o.status));
  const name = c.erasedAt ? "Erased customer" : `${c.firstName} ${c.lastName}`.trim() || c.email;
  const paid = orders.filter((o) => o.paidAt);
  const avg = paid.length ? Math.round(c.totalSpentCents / paid.length) : 0;

  return (
    <>
      <PageHeader
        title={name}
        description={
          c.erasedAt ? (
            `Personal details erased on ${formatDateTime(c.erasedAt)}. Orders below keep their amounts only.`
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              {c.email}
              {c.userId ? <Badge tone="gold">Account</Badge> : <Badge>Guest</Badge>}
              {c.whatsappOptIn ? <Badge>WhatsApp opted in</Badge> : null}
            </span>
          )
        }
        action={
          <Link href="/admin/customers" className={buttonClass("secondary")}>
            All customers
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            {[
              ["Orders", String(c.orderCount)],
              ["Spent", formatMoney(c.totalSpentCents)],
              ["Average order", formatMoney(avg)],
              ["Customer since", formatDateTime(c.createdAt).split(",")[0] ?? ""],
            ].map(([label, value]) => (
              <div key={label} className="rounded-[var(--radius-lg)] border border-line px-5 py-4">
                <p className="text-[13px] text-muted">{label}</p>
                <p className="mt-1 text-[20px] font-semibold tracking-[-0.01em]">{value}</p>
              </div>
            ))}
          </div>
          <Card>
            <CardHeader title="Orders" />
            {orders.length ? (
              <DataTable head={["Order", "Date", "Status", "Payment", "Total"]}>
                {orders.map((o) => (
                  <tr key={o.id} className="hover:bg-mist/60">
                    <Td>
                      <Link href={`/admin/orders/${o.id}`} className="font-medium hover:underline">
                        {o.number}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap text-muted">{formatDateTime(o.createdAt)}</Td>
                    <Td>
                      <OrderStatusBadge status={o.status} />
                    </Td>
                    <Td>
                      <PaymentBadge status={o.paymentStatus} />
                    </Td>
                    <Td className="text-right whitespace-nowrap">{formatMoney(o.totalCents)}</Td>
                  </tr>
                ))}
              </DataTable>
            ) : (
              <EmptyState title="No orders yet" />
            )}
          </Card>
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
            <Card>
              <CardHeader title="Saved addresses" />
              <ul className="divide-y divide-line text-sm">
                {addresses.length ? (
                  addresses.map((a) => (
                    <li key={a.id} className="px-6 py-4 leading-relaxed">
                      {a.isDefault ? <Badge tone="gold">Default</Badge> : null}
                      <p className="mt-1">
                        {a.address.firstName} {a.address.lastName}, {a.address.phone}
                      </p>
                      <p className="text-muted">
                        {[
                          a.address.line1,
                          a.address.line2,
                          a.address.suburb,
                          a.address.city,
                          a.address.province,
                          a.address.postalCode,
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    </li>
                  ))
                ) : (
                  <li className="px-6 py-4 text-muted">None saved.</li>
                )}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Wishlist" />
              <ul className="divide-y divide-line text-sm">
                {wishlist.length ? (
                  wishlist.map((w) => (
                    <li key={w.id} className="flex justify-between gap-3 px-6 py-3">
                      <Link href={`/admin/products/${w.id}`} className="hover:underline">
                        {w.title}
                      </Link>
                      <span className="text-muted">{formatDateTime(w.at).split(",")[0]}</span>
                    </li>
                  ))
                ) : (
                  <li className="px-6 py-4 text-muted">Nothing saved.</li>
                )}
              </ul>
            </Card>
          </div>
        </div>

        <div className="space-y-6">
          {c.erasedAt ? null : (
            <Card>
              <CardHeader title="Contact" />
              <ActionForm
                action={saveCustomerAction.bind(null, c.id)}
                className="px-6 py-5"
                variant="secondary"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="First name" htmlFor="firstName">
                    <Input id="firstName" name="firstName" defaultValue={c.firstName} />
                  </Field>
                  <Field label="Last name" htmlFor="lastName">
                    <Input id="lastName" name="lastName" defaultValue={c.lastName} />
                  </Field>
                </div>
                <Field label="Phone" htmlFor="phone">
                  <Input id="phone" name="phone" defaultValue={c.phone} />
                </Field>
                <Toggle
                  name="whatsappOptIn"
                  defaultChecked={c.whatsappOptIn}
                  label="WhatsApp updates"
                  help="Only switch on when the customer asked you to. The change is recorded."
                />
              </ActionForm>
            </Card>
          )}
          <Card>
            <CardHeader title="Internal notes" description="Only staff see these." />
            <ActionForm action={saveNotesAction.bind(null, c.id)} className="px-6 py-5" variant="secondary">
              <Textarea name="notes" rows={4} defaultValue={c.notes} aria-label="Notes" />
            </ActionForm>
          </Card>
          <Card>
            <CardHeader title="Consent history" />
            <ul className="divide-y divide-line text-sm">
              {consents.length ? (
                consents.map((x) => (
                  <li key={x.id} className="px-6 py-3">
                    <span className={x.granted ? "text-ink" : "text-danger"}>
                      {x.kind === "terms"
                        ? "Accepted terms"
                        : x.granted
                          ? "WhatsApp opt-in"
                          : "WhatsApp opt-out"}
                    </span>
                    <span className="block text-[12px] text-muted">
                      {formatDateTime(x.createdAt)} · {x.source}
                      {x.ip ? ` · ${x.ip}` : ""}
                    </span>
                  </li>
                ))
              ) : (
                <li className="px-6 py-4 text-muted">No consents recorded yet.</li>
              )}
            </ul>
          </Card>
          <Card>
            <CardHeader
              title="Privacy (POPIA)"
              description="Answer an access request with the download. Erasing removes their name, contact details, addresses and wishlist everywhere, and closes their sign-in. Order numbers and amounts stay for your accounting."
            />
            <div className="space-y-4 px-6 py-5">
              <a href={`/admin/customers/${c.id}/export`} className={buttonClass("secondary")}>
                Download their data
              </a>
              {c.erasedAt ? null : open.length ? (
                <p className="text-sm text-muted">
                  Erasing is available once {open.map((o) => o.number).join(", ")}{" "}
                  {open.length === 1 ? "is" : "are"} finished or cancelled.
                </p>
              ) : (
                <SensitiveButton
                  action={eraseCustomerAction.bind(null, c.id)}
                  label="Erase personal details"
                  confirm={`Erase ${name}'s personal details? This cannot be undone.`}
                />
              )}
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
