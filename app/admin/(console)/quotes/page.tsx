import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { QUOTE_STATUS_LABELS, QUOTE_STATUSES, type QuoteStatus } from "@/server/quotes/service";
import { buttonClass } from "@/ui/button";
import { Input } from "@/ui/form";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Bulk quotes" };

const T = schema.quoteRequests;

const quoteTone = (s: string) =>
  (s === "new" ? "gold" : s === "accepted" ? "success" : "neutral") as "gold" | "success" | "neutral";

export default async function Quotes({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const sp = await searchParams;
  const where: SQL[] = [];
  if (sp.status && (QUOTE_STATUSES as readonly string[]).includes(sp.status))
    where.push(eq(T.status, sp.status as QuoteStatus));
  if (sp.q?.trim()) {
    const q = `%${sp.q.trim()}%`;
    where.push(or(ilike(T.number, q), ilike(T.name, q), ilike(T.email, q), ilike(T.organisation, q))!);
  }
  const db = getDb();
  const [rows, counts] = await Promise.all([
    db
      .select()
      .from(T)
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(T.createdAt))
      .limit(200),
    db.select({ status: T.status, n: count() }).from(T).groupBy(T.status),
  ]);
  const n = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
  return (
    <>
      <PageHeader
        title="Bulk quotes"
        description="Requests from the Group orders page. Send a quote and the customer gets a link to pay it."
        action={
          <a href="/bulk" target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
            View the request page
          </a>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...QUOTE_STATUSES].map((s) => (
          <Link
            key={s ?? "all"}
            href={s ? `/admin/quotes?status=${s}` : "/admin/quotes"}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${sp.status === s ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {s ? `${QUOTE_STATUS_LABELS[s]} (${n(s)})` : "All"}
          </Link>
        ))}
      </div>
      <form className="mb-5 flex gap-3" method="get">
        {sp.status ? <input type="hidden" name="status" value={sp.status} /> : null}
        <Input
          name="q"
          defaultValue={sp.q}
          placeholder="Number, name, email or group"
          className="w-72"
          aria-label="Search"
        />
        <button type="submit" className={buttonClass("secondary")}>
          Search
        </button>
      </form>
      <Card>
        {rows.length ? (
          <DataTable head={["Request", "Received", "From", "Pieces", "Needed by", "Status"]}>
            {rows.map((q) => (
              <tr key={q.id} className="hover:bg-mist/60">
                <Td>
                  <Link href={`/admin/quotes/${q.id}`} className="font-medium hover:underline">
                    {q.number}
                  </Link>
                </Td>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(q.createdAt)}</Td>
                <Td>
                  {q.name}
                  <div className="text-[12px] text-muted">{q.organisation || q.email}</div>
                </Td>
                <Td>{q.items.reduce((s, i) => s + i.quantity, 0)}</Td>
                <Td className="whitespace-nowrap">{q.neededBy ?? ""}</Td>
                <Td>
                  <Badge tone={quoteTone(q.status)}>{QUOTE_STATUS_LABELS[q.status]}</Badge>
                </Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No quote requests">Requests from the Group orders page appear here.</EmptyState>
        )}
      </Card>
    </>
  );
}
