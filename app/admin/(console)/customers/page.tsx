import { count, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import {
  CUSTOMER_FILTERS,
  CUSTOMER_SORTS,
  type CustomerSearch,
  customerQuery,
} from "@/server/customers/admin-query";
import { buttonClass } from "@/ui/button";
import { Input, Select } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, EmptyState, PageHeader, Stat } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Customers" };

const T = schema.customers;
const PAGE = 50;

export default async function Customers({ searchParams }: { searchParams: Promise<CustomerSearch> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const db = getDb();
  const { where, orderBy } = customerQuery(sp);
  const [rows, [total], [stats]] = await Promise.all([
    db
      .select()
      .from(T)
      .where(where)
      .orderBy(...orderBy)
      .limit(PAGE)
      .offset((page - 1) * PAGE),
    db.select({ n: count() }).from(T).where(where),
    db
      .select({
        customers: sql<number>`count(*) filter (where ${T.erasedAt} is null)::int`,
        buyers: sql<number>`count(*) filter (where ${T.orderCount} > 0 and ${T.erasedAt} is null)::int`,
        repeat: sql<number>`count(*) filter (where ${T.orderCount} > 1 and ${T.erasedAt} is null)::int`,
        accounts: sql<number>`count(*) filter (where ${T.userId} is not null)::int`,
        spent: sql<number>`coalesce(sum(${T.totalSpentCents}) filter (where ${T.orderCount} > 0), 0)::bigint`,
      })
      .from(T),
  ]);
  const pages = Math.max(1, Math.ceil((total?.n ?? 0) / PAGE));
  const link = (patch: Partial<CustomerSearch>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) q.set(k, String(v));
    return `/admin/customers?${q}`;
  };
  const buyers = stats?.buyers ?? 0;
  return (
    <>
      <PageHeader
        title="Customers"
        description="Everyone who has ordered or signed up. Guests are matched by email, and their orders join their account when they sign up."
        action={
          <a
            href={`/admin/customers-export?${new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][])}`}
            className={buttonClass("secondary")}
          >
            Export CSV
          </a>
        }
      />
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-4">
        <Stat
          label="Customers"
          value={stats?.customers ?? 0}
          hint={`${stats?.accounts ?? 0} with an account`}
        />
        <Stat label="Have bought" value={buyers} />
        <Stat
          label="Came back"
          value={buyers ? `${Math.round(((stats?.repeat ?? 0) / buyers) * 100)}%` : "0%"}
          hint={`${stats?.repeat ?? 0} ordered more than once`}
        />
        <Stat
          label="Average lifetime value"
          value={formatMoney(buyers ? Math.round(Number(stats?.spent ?? 0) / buyers) : 0)}
        />
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        {CUSTOMER_FILTERS.map((f) => (
          <Link
            key={f.label}
            href={link({ filter: f.value, page: undefined })}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${sp.filter === f.value ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {f.label}
          </Link>
        ))}
      </div>
      <form className="mb-5 flex flex-wrap items-end gap-3" method="get">
        {sp.filter ? <input type="hidden" name="filter" value={sp.filter} /> : null}
        <Input
          name="q"
          defaultValue={sp.q}
          placeholder="Name, email or phone"
          className="w-72"
          aria-label="Search"
        />
        <Select name="sort" defaultValue={sp.sort ?? "recent"} className="w-44" aria-label="Sort">
          {Object.entries(CUSTOMER_SORTS).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </Select>
        <button type="submit" className={buttonClass("secondary")}>
          Search
        </button>
      </form>
      <Card>
        {rows.length ? (
          <DataTable head={["Customer", "Phone", "Orders", "Spent", "Last order", "Since"]}>
            {rows.map((c) => (
              <tr key={c.id} className="hover:bg-mist/60">
                <Td>
                  <Link href={`/admin/customers/${c.id}`} className="font-medium hover:underline">
                    {c.erasedAt ? "Erased customer" : `${c.firstName} ${c.lastName}`.trim() || c.email}
                  </Link>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                    {c.erasedAt ? null : c.email}
                    {c.userId ? <Badge tone="gold">Account</Badge> : null}
                    {c.whatsappOptIn ? <Badge>WhatsApp</Badge> : null}
                  </div>
                </Td>
                <Td className="text-[13px]">{c.phone}</Td>
                <Td>{c.orderCount}</Td>
                <Td className="whitespace-nowrap">{formatMoney(c.totalSpentCents)}</Td>
                <Td className="whitespace-nowrap text-muted">
                  {c.lastOrderAt ? formatDateTime(c.lastOrderAt) : ""}
                </Td>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(c.createdAt)}</Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No customers found">
            Customers appear here after their first checkout or sign-in.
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
