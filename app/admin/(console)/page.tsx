import { count, desc, eq } from "drizzle-orm";
import { ArrowDownRight, ArrowUpRight, Check, Circle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { OrderStatusBadge } from "@/admin/order-status";
import { RevenueChart } from "@/admin/revenue-chart";
import { getDb, schema } from "@/db/client";
import { funnel, revenueByDay, salesSummary, topProducts, workQueue } from "@/server/analytics/dashboard";
import { requireAdmin } from "@/server/auth/admin";
import { cached } from "@/server/cache";
import { listPages } from "@/server/content/pages";
import { listIntegrationViews } from "@/server/integrations/service";
import { getSetting } from "@/server/settings/service";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat } from "@/ui/surface";

export const metadata: Metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const admin = await requireAdmin();
  const db = getDb();
  // Figures are kept for 30 seconds (cleared at once by any admin change); the rest is live.
  const stats = cached("admin:dashboard", [], 30_000, () =>
    Promise.all([
      salesSummary(db),
      revenueByDay(db, 30),
      funnel(db, 30),
      topProducts(db, 30, 5),
      workQueue(db),
    ]),
  );
  const [views, profile, bank, [pending], [dead], events, [sales, daily, steps, top, work], pages] =
    await Promise.all([
      listIntegrationViews(db),
      getSetting(db, "store.profile"),
      getSetting(db, "store.eft_bank_details"),
      db.select({ n: count() }).from(schema.jobs).where(eq(schema.jobs.status, "pending")),
      db.select({ n: count() }).from(schema.jobs).where(eq(schema.jobs.status, "dead")),
      db.select().from(schema.systemEvents).orderBy(desc(schema.systemEvents.createdAt)).limit(6),
      stats,
      listPages(db),
    ]);
  const policies = pages.filter((p) => p.kind === "policy");
  const on = (key: string) => views.find((v) => v.key === key)?.enabled ?? false;

  const checklist = [
    {
      done: Boolean(profile.supportEmail && profile.addressLine1),
      label: "Store profile and contact details",
      href: "/admin/settings",
    },
    { done: Boolean(bank.accountNumber), label: "EFT bank details", href: "/admin/settings" },
    {
      done: on("yoco") || on("bobpay"),
      label: "A card payment gateway (Yoco or BobPay)",
      href: "/admin/integrations",
    },
    { done: on("courier_guy"), label: "The Courier Guy", href: "/admin/integrations" },
    {
      done: on("resend") || on("smtp"),
      label: "Email sending (Resend or SMTP)",
      href: "/admin/integrations",
    },
    {
      done: policies.length > 0 && policies.every((p) => !p.starterWording),
      label: "Read and publish your terms, returns, privacy and shipping pages",
      href: "/admin/design",
    },
    { done: admin.hasMfa, label: "Two-factor authentication on your account", href: "/admin/settings" },
  ];
  const doneCount = checklist.filter((c) => c.done).length;

  const ready = doneCount === checklist.length;
  const tasks = [
    { n: work.toFulfil, label: "to pack and send", href: "/admin/orders?status=processing" },
    { n: work.awaitingEft, label: "awaiting EFT", href: "/admin/orders?status=awaiting_eft" },
    { n: work.pendingReviews, label: "reviews to approve", href: "/admin/reviews" },
    { n: work.newQuotes, label: "new quote requests", href: "/admin/quotes?status=new" },
  ];
  const topVisits = steps[0]?.sessions ?? 0;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Net sales are counted on the day an order is paid, after refunds."
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.2fr_2fr]">
        <Card className="flex flex-col justify-between p-6">
          <div>
            <p className="text-[13px] text-muted">Net sales, last 30 days</p>
            <p className="mt-2 text-[48px] leading-none font-semibold tracking-[-0.03em]">
              {formatMoney(sales.month.revenueCents)}
            </p>
            <Delta now={sales.month.revenueCents} before={sales.prevMonth.revenueCents} />
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-line pt-5 text-[13px]">
            <div>
              <dt className="text-muted">Today</dt>
              <dd className="mt-1 text-[17px] font-semibold">{formatMoney(sales.today.revenueCents)}</dd>
              <dd className="text-muted">
                {sales.today.orders} {sales.today.orders === 1 ? "order" : "orders"}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Last 7 days</dt>
              <dd className="mt-1 text-[17px] font-semibold">{formatMoney(sales.week.revenueCents)}</dd>
              <dd className="text-muted">
                {sales.week.orders} {sales.week.orders === 1 ? "order" : "orders"}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Orders, 30 days</dt>
              <dd className="mt-1 text-[17px] font-semibold">{sales.month.orders}</dd>
              <dd>
                <Delta now={sales.month.orders} before={sales.prevMonth.orders} small />
              </dd>
            </div>
            <div>
              <dt className="text-muted">Average order</dt>
              <dd className="mt-1 text-[17px] font-semibold">{formatMoney(sales.aovCents)}</dd>
              <dd>
                <Delta now={sales.aovCents} before={sales.prevAovCents} small />
              </dd>
            </div>
          </dl>
        </Card>
        <Card>
          <CardHeader
            title="Net sales per day"
            description="Last 30 days. Hover or tab to a day for details."
          />
          <div className="px-6 py-5">
            <RevenueChart data={daily} />
          </div>
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tasks.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            className="rounded-[var(--radius-lg)] border border-line bg-paper p-5 transition hover:border-ink"
          >
            <p className="text-[28px] font-semibold tracking-[-0.02em]">{t.n}</p>
            <p className="text-[13px] text-muted">{t.label}</p>
          </Link>
        ))}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="Recent orders"
            action={
              <Link href="/admin/orders" className="text-sm text-gold-deep">
                View all
              </Link>
            }
          />
          {work.recent.length ? (
            <ul className="divide-y divide-line">
              {work.recent.map((o) => (
                <li key={o.id}>
                  <Link
                    href={`/admin/orders/${o.id}`}
                    className="flex items-center gap-3 px-6 py-3 text-sm hover:bg-mist/60"
                  >
                    <span className="w-36 shrink-0 font-medium">{o.number}</span>
                    <span className="min-w-0 flex-1 truncate text-muted">
                      {`${o.firstName} ${o.lastName}`.trim()}
                    </span>
                    <OrderStatusBadge status={o.status} />
                    <span className="w-24 shrink-0 text-right tabular-nums">{formatMoney(o.totalCents)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No orders yet">Orders appear here as soon as they are placed.</EmptyState>
          )}
        </Card>
        <Card>
          <CardHeader
            title="How shoppers move through the store"
            description="Browsing sessions in the last 30 days that reached each step."
          />
          <ol className="space-y-3 px-6 py-5">
            {steps.map((s, i) => {
              const prev = i ? steps[i - 1]!.sessions : 0;
              const pct = topVisits ? (s.sessions / topVisits) * 100 : 0;
              return (
                <li key={s.type}>
                  <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
                    <span>{s.label}</span>
                    <span className="tabular-nums">
                      <span className="font-semibold">{s.sessions.toLocaleString("en-ZA")}</span>
                      {i && prev ? (
                        <span className="ml-2 text-muted">
                          {Math.round((s.sessions / prev) * 100)}% of previous
                        </span>
                      ) : null}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-mist">
                    <div
                      className="h-2 rounded-full bg-gold-deep"
                      style={{ width: `${s.sessions ? Math.max(pct, 1) : 0}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        </Card>
        <Card>
          <CardHeader
            title="Best sellers"
            description="Units sold in the last 30 days, gift boxes counted once."
          />
          {top.length ? (
            <ol className="divide-y divide-line">
              {top.map((p, i) => (
                <li key={`${p.productId}-${p.title}`} className="flex items-center gap-3 px-6 py-3 text-sm">
                  <span className="w-5 text-muted tabular-nums">{i + 1}</span>
                  {p.productId ? (
                    <Link
                      href={`/admin/products/${p.productId}`}
                      className="min-w-0 flex-1 truncate hover:underline"
                    >
                      {p.title}
                    </Link>
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                  )}
                  <span className="tabular-nums">{p.units} sold</span>
                  <span className="w-24 text-right text-muted tabular-nums">
                    {formatMoney(p.revenueCents)}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState title="No sales yet" />
          )}
        </Card>
        <Card>
          <CardHeader
            title="Low stock"
            action={
              <Link href="/admin/inventory?low=1" className="text-sm text-gold-deep">
                View all
              </Link>
            }
          />
          {work.lowStock.length ? (
            <ul className="divide-y divide-line">
              {work.lowStock.map((v) => (
                <li key={v.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    {v.product}
                    {v.variant !== "Default" ? <span className="text-muted">, {v.variant}</span> : null}
                  </span>
                  <span className="text-muted">{v.sku}</span>
                  <Badge tone={v.available <= 0 ? "danger" : "warning"}>
                    {v.available <= 0 ? "Sold out" : `${v.available} left`}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Stock is healthy">Nothing is at or below its alert level.</EmptyState>
          )}
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat
          label="Set-up"
          value={`${doneCount} of ${checklist.length}`}
          hint={ready ? "all steps complete" : "steps complete"}
        />
        <Stat
          label="Integrations on"
          value={views.filter((v) => v.enabled).length}
          hint={`of ${views.length} available`}
        />
        <Stat
          label="Background jobs"
          value={pending?.n ?? 0}
          hint={
            dead?.n ? <span className="text-danger">{dead.n} failed, see Logs</span> : "waiting, none failed"
          }
        />
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Get ready to sell" />
          <ul className="divide-y divide-line">
            {checklist.map((c) => (
              <li key={c.label}>
                <Link
                  href={c.href}
                  className="flex items-center gap-3 px-6 py-3.5 text-[15px] hover:bg-mist/60"
                >
                  {c.done ? (
                    <Check size={18} className="text-gold-deep" aria-label="Done" />
                  ) : (
                    <Circle size={18} className="text-line" aria-label="Not done" />
                  )}
                  <span className={c.done ? "text-muted" : undefined}>{c.label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader
            title="Recent system events"
            action={
              <Link href="/admin/logs?tab=events" className="text-sm text-gold-deep">
                View all
              </Link>
            }
          />
          {events.length ? (
            <ul className="divide-y divide-line">
              {events.map((e) => (
                <li key={e.id} className="flex items-start gap-3 px-6 py-3.5">
                  <Badge
                    tone={e.level === "error" ? "danger" : e.level === "warning" ? "warning" : "neutral"}
                  >
                    {e.level}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{e.message}</p>
                    <p className="text-[12px] text-muted">
                      {e.source} · {formatDateTime(e.createdAt)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="All quiet">
              Errors and warnings from payments, couriers and jobs will show here.
            </EmptyState>
          )}
        </Card>
      </div>
    </>
  );
}

function Delta({ now, before, small }: { now: number; before: number; small?: boolean }) {
  if (!before) return small ? <span className="text-muted">No earlier data</span> : null;
  const pct = Math.round(((now - before) / before) * 100);
  const up = pct >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <p
      className={`${small ? "" : "mt-2 "}flex items-center gap-1 text-[13px] ${up ? "text-success" : "text-danger"}`}
    >
      <Icon size={14} aria-hidden />
      {up ? "Up" : "Down"} {Math.abs(pct)}% <span className="text-muted">vs the 30 days before</span>
    </p>
  );
}
