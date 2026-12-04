import { and, count, desc, eq, gte, ilike, lte, or, type SQL } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { ORDER_STATUS_LABELS, OrderStatusBadge, PaymentBadge } from "@/admin/order-status";
import { getDb, schema } from "@/db/client";
import { ORDER_STATUSES } from "@/db/schema/commerce";
import { DELIVERY_LABELS } from "@/server/orders/context";
import { buttonClass } from "@/ui/button";
import { Input, Select } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { LiveRefresh } from "@/ui/live-refresh";
import { Card, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Orders" };

const T = schema;
const PAGE = 50;

type Search = { q?: string; status?: string; payment?: string; from?: string; to?: string; page?: string };

export default async function Orders({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (sp.status === "open")
    where.push(or(eq(T.orders.status, "processing"), eq(T.orders.status, "ready_for_pickup"))!);
  else if (sp.status && (ORDER_STATUSES as readonly string[]).includes(sp.status))
    where.push(eq(T.orders.status, sp.status as (typeof ORDER_STATUSES)[number]));
  if (sp.payment === "paid" || sp.payment === "unpaid" || sp.payment === "refunded")
    where.push(eq(T.orders.paymentStatus, sp.payment));
  if (sp.q) {
    const q = `%${sp.q.trim()}%`;
    where.push(
      or(
        ilike(T.orders.number, q),
        ilike(T.orders.email, q),
        ilike(T.orders.firstName, q),
        ilike(T.orders.lastName, q),
        ilike(T.orders.phone, q),
      )!,
    );
  }
  if (sp.from) where.push(gte(T.orders.createdAt, new Date(`${sp.from}T00:00:00+02:00`)));
  if (sp.to) where.push(lte(T.orders.createdAt, new Date(`${sp.to}T23:59:59+02:00`)));
  const db = getDb();
  const cond = where.length ? and(...where) : undefined;
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(T.orders)
      .where(cond)
      .orderBy(desc(T.orders.createdAt))
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ n: count() }).from(T.orders).where(cond),
  ]);
  const pages = Math.max(1, Math.ceil((total?.n ?? 0) / PAGE));
  const link = (patch: Partial<Search>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) q.set(k, String(v));
    return `/admin/orders?${q}`;
  };
  const quick = [
    { label: "All", status: undefined },
    { label: "To fulfil", status: "open" },
    { label: "Awaiting EFT", status: "awaiting_eft" },
    { label: "Shipped", status: "shipped" },
    { label: "Cancelled", status: "cancelled" },
  ];
  return (
    <>
      <LiveRefresh
        url="/api/admin/orders/version"
        fastMs={10_000}
        slowMs={30_000}
        fastForMs={10 * 60_000}
        stopAfterMs={4 * 3_600_000}
      />
      <PageHeader
        title="Orders"
        description={`${total?.n ?? 0} ${total?.n === 1 ? "order" : "orders"}`}
        action={
          <a
            href={`/admin/orders-export?${new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][])}`}
            className={buttonClass("secondary")}
          >
            Export CSV
          </a>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {quick.map((qk) => (
          <Link
            key={qk.label}
            href={link({ status: qk.status, page: undefined })}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${sp.status === qk.status ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {qk.label}
          </Link>
        ))}
      </div>
      <form className="mb-5 flex flex-wrap items-end gap-3" method="get">
        <Input
          name="q"
          defaultValue={sp.q}
          placeholder="Order number, name, email or phone"
          className="w-72"
          aria-label="Search"
        />
        <Select name="status" defaultValue={sp.status ?? ""} className="w-44" aria-label="Status">
          <option value="">Any status</option>
          <option value="open">To fulfil</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ORDER_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        <Select name="payment" defaultValue={sp.payment ?? ""} className="w-36" aria-label="Payment">
          <option value="">Any payment</option>
          <option value="paid">Paid</option>
          <option value="unpaid">Unpaid</option>
          <option value="refunded">Refunded</option>
        </Select>
        <Input type="date" name="from" defaultValue={sp.from} className="w-40" aria-label="From" />
        <Input type="date" name="to" defaultValue={sp.to} className="w-40" aria-label="To" />
        <button type="submit" className={buttonClass("secondary")}>
          Filter
        </button>
      </form>
      <Card>
        {rows.length ? (
          <DataTable head={["Order", "Date", "Customer", "Status", "Payment", "Delivery", "Total"]}>
            {rows.map((o) => (
              <tr key={o.id} className="hover:bg-mist/60">
                <Td>
                  <Link href={`/admin/orders/${o.id}`} className="font-medium hover:underline">
                    {o.number}
                  </Link>
                </Td>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(o.createdAt)}</Td>
                <Td>
                  {o.firstName} {o.lastName}
                  <div className="text-[12px] text-muted">{o.email}</div>
                </Td>
                <Td>
                  <OrderStatusBadge status={o.status} />
                </Td>
                <Td>
                  <PaymentBadge status={o.paymentStatus} />
                  <div className="text-[12px] text-muted uppercase">{o.paymentMethod}</div>
                </Td>
                <Td className="text-[13px]">{o.delivery ? DELIVERY_LABELS[o.delivery.method] : ""}</Td>
                <Td className="text-right whitespace-nowrap">{formatMoney(o.totalCents)}</Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No orders found">
            Orders appear here as soon as a customer checks out.
          </EmptyState>
        )}
      </Card>
      {pages > 1 ? (
        <div className="mt-5 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={link({ page: String(page - 1) })}>Previous</Link> : <span />}
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          {page < pages ? <Link href={link({ page: String(page + 1) })}>Next</Link> : <span />}
        </div>
      ) : null}
    </>
  );
}
