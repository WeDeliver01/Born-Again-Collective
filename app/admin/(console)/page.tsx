import { count, desc, eq } from "drizzle-orm";
import { Check, Circle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { requireAdmin } from "@/server/auth/admin";
import { integrations } from "@/server/integrations/registry";
import { getIntegrationView } from "@/server/integrations/service";
import { getSetting } from "@/server/settings/service";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat } from "@/ui/surface";

export const metadata: Metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const admin = await requireAdmin();
  const db = getDb();
  const [views, profile, bank, [pending], [dead], events] = await Promise.all([
    Promise.all(integrations.map((i) => getIntegrationView(db, i.key))),
    getSetting(db, "store.profile"),
    getSetting(db, "store.eft_bank_details"),
    db.select({ n: count() }).from(schema.jobs).where(eq(schema.jobs.status, "pending")),
    db.select({ n: count() }).from(schema.jobs).where(eq(schema.jobs.status, "dead")),
    db.select().from(schema.systemEvents).orderBy(desc(schema.systemEvents.createdAt)).limit(6),
  ]);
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
    { done: admin.hasMfa, label: "Two-factor authentication on your account", href: "/admin/settings" },
  ];
  const doneCount = checklist.filter((c) => c.done).length;

  return (
    <>
      <PageHeader title="Dashboard" description="Sales analytics appear here once the store takes orders." />
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Set-up" value={`${doneCount} of ${checklist.length}`} hint="steps complete" />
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
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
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
