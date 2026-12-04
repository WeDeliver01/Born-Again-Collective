import { and, count, desc, eq, gte, lte, type SQL, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { PAYMENT_METHODS } from "@/db/schema/commerce";
import { PAYMENT_LABELS } from "@/server/payments/methods";
import { buttonClass } from "@/ui/button";
import { Input, Select } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Transactions" };

const T = schema;
const PAGE = 50;
const STATUSES = ["succeeded", "pending", "failed", "cancelled"] as const;
const SHORT_LABELS = { yoco: "Yoco card", bobpay: "BobPay", eft: "Manual EFT" } as const;

type Search = { provider?: string; status?: string; from?: string; to?: string; page?: string };

function sastStartOfMonth(): Date {
  const now = new Date(Date.now() + 2 * 3600_000);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 2 * 3600_000);
}

export default async function Transactions({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const where: SQL[] = [];
  if (sp.provider && (PAYMENT_METHODS as readonly string[]).includes(sp.provider))
    where.push(eq(T.payments.provider, sp.provider as (typeof PAYMENT_METHODS)[number]));
  if (sp.status && (STATUSES as readonly string[]).includes(sp.status))
    where.push(eq(T.payments.status, sp.status as (typeof STATUSES)[number]));
  if (sp.from) where.push(gte(T.payments.createdAt, new Date(`${sp.from}T00:00:00+02:00`)));
  if (sp.to) where.push(lte(T.payments.createdAt, new Date(`${sp.to}T23:59:59+02:00`)));
  const cond = where.length ? and(...where) : undefined;
  const db = getDb();
  const monthStart = sastStartOfMonth();

  const [rows, [total], byProvider, [refundTotals], refunds] = await Promise.all([
    db
      .select({ p: T.payments, number: T.orders.number, email: T.orders.email })
      .from(T.payments)
      .innerJoin(T.orders, eq(T.orders.id, T.payments.orderId))
      .where(cond)
      .orderBy(desc(T.payments.createdAt))
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ n: count() }).from(T.payments).where(cond),
    db
      .select({
        provider: T.payments.provider,
        cents: sql<number>`coalesce(sum(${T.payments.amountCents}), 0)::int`,
        n: count(),
      })
      .from(T.payments)
      .where(and(eq(T.payments.status, "succeeded"), gte(T.payments.updatedAt, monthStart)))
      .groupBy(T.payments.provider),
    db
      .select({ cents: sql<number>`coalesce(sum(${T.refunds.amountCents}), 0)::int` })
      .from(T.refunds)
      .where(and(eq(T.refunds.status, "succeeded"), gte(T.refunds.createdAt, monthStart))),
    db
      .select({ r: T.refunds, number: T.orders.number })
      .from(T.refunds)
      .innerJoin(T.orders, eq(T.orders.id, T.refunds.orderId))
      .orderBy(desc(T.refunds.createdAt))
      .limit(20),
  ]);
  const taken = byProvider.reduce((s, r) => s + r.cents, 0);
  const paymentCount = byProvider.reduce((s, r) => s + r.n, 0);
  const pages = Math.max(1, Math.ceil((total?.n ?? 0) / PAGE));
  const link = (patch: Partial<Search>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) q.set(k, String(v));
    return `/admin/transactions?${q}`;
  };

  return (
    <>
      <PageHeader
        title="Transactions"
        description="Every payment attempt and refund. A payment is only marked succeeded by a verified gateway notification or your EFT confirmation."
      />
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Taken this month"
          value={formatMoney(taken)}
          hint={paymentCount === 1 ? "1 payment" : `${paymentCount} payments`}
        />
        {PAYMENT_METHODS.map((m) => {
          const r = byProvider.find((x) => x.provider === m);
          return (
            <Stat
              key={m}
              label={SHORT_LABELS[m]}
              value={formatMoney(r?.cents ?? 0)}
              hint={`${r?.n ?? 0} this month`}
            />
          );
        })}
      </div>
      <p className="-mt-4 mb-8 text-[13px] text-muted">
        Refunded this month: {formatMoney(refundTotals?.cents ?? 0)}. Net:{" "}
        {formatMoney(taken - (refundTotals?.cents ?? 0))}.
      </p>

      <form className="mb-5 flex flex-wrap items-end gap-3" method="get">
        <Select name="provider" defaultValue={sp.provider ?? ""} className="w-40" aria-label="Method">
          <option value="">Any method</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {PAYMENT_LABELS[m]}
            </option>
          ))}
        </Select>
        <Select name="status" defaultValue={sp.status ?? ""} className="w-40" aria-label="Status">
          <option value="">Any status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s[0]!.toUpperCase() + s.slice(1)}
            </option>
          ))}
        </Select>
        <Input type="date" name="from" defaultValue={sp.from} className="w-40" aria-label="From" />
        <Input type="date" name="to" defaultValue={sp.to} className="w-40" aria-label="To" />
        <button type="submit" className={buttonClass("secondary")}>
          Filter
        </button>
      </form>

      <Card>
        {rows.length ? (
          <DataTable head={["Date", "Order", "Method", "Status", "Reference", "Mode", "Amount"]}>
            {rows.map(({ p, number, email }) => (
              <tr key={p.id} className="hover:bg-mist/60">
                <Td className="whitespace-nowrap text-muted">{formatDateTime(p.createdAt)}</Td>
                <Td>
                  <Link href={`/admin/orders/${p.orderId}`} className="font-medium hover:underline">
                    {number}
                  </Link>
                  <div className="text-[12px] text-muted">{email}</div>
                </Td>
                <Td>{PAYMENT_LABELS[p.provider]}</Td>
                <Td>
                  <Badge
                    tone={p.status === "succeeded" ? "success" : p.status === "failed" ? "danger" : "neutral"}
                  >
                    {p.status}
                  </Badge>
                  {p.failureReason ? <div className="text-[12px] text-muted">{p.failureReason}</div> : null}
                </Td>
                <Td className="font-mono text-[11px] text-muted">{p.providerRef ?? p.checkoutId ?? ""}</Td>
                <Td className="text-[13px]">{p.provider === "eft" ? "" : p.mode}</Td>
                <Td className="text-right whitespace-nowrap">{formatMoney(p.amountCents)}</Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No transactions yet">Payments appear here as customers check out.</EmptyState>
        )}
      </Card>
      {pages > 1 ? (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-muted">
            Page {page} of {pages}
          </span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link href={link({ page: String(page - 1) })} className={buttonClass("secondary")}>
                Previous
              </Link>
            ) : null}
            {page < pages ? (
              <Link href={link({ page: String(page + 1) })} className={buttonClass("secondary")}>
                Next
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

      <Card className="mt-10">
        <CardHeader title="Recent refunds" />
        {refunds.length ? (
          <DataTable head={["Date", "Order", "How", "Status", "Reason", "By", "Amount"]}>
            {refunds.map(({ r, number }) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(r.createdAt)}</Td>
                <Td>
                  <Link href={`/admin/orders/${r.orderId}`} className="font-medium hover:underline">
                    {number}
                  </Link>
                </Td>
                <Td>{r.method === "gateway" ? "Gateway" : "Manual"}</Td>
                <Td>
                  <Badge
                    tone={r.status === "succeeded" ? "success" : r.status === "failed" ? "danger" : "warning"}
                  >
                    {r.status}
                  </Badge>
                </Td>
                <Td className="max-w-xs text-[13px]">{r.reason}</Td>
                <Td className="text-[12px] text-muted">{r.actorEmail}</Td>
                <Td className="text-right whitespace-nowrap">{formatMoney(r.amountCents)}</Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No refunds">Refunds are made from an order's page.</EmptyState>
        )}
      </Card>
    </>
  );
}
