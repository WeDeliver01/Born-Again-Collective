import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db/client";
import { listIntegrationViews } from "@/server/integrations/service";
import { whatsappReady } from "@/server/messaging/whatsapp";
import { type CartFilter, listAbandonedCarts, recoveryOverview } from "@/server/recovery/service";
import { getSetting } from "@/server/settings/service";
import { buttonClass } from "@/ui/button";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, EmptyState, PageHeader, Stat } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Abandoned bags" };

const FILTERS: { value: CartFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "reminded", label: "Reminded" },
  { value: "recovered", label: "Recovered" },
  { value: "stopped", label: "Asked to stop" },
];

function minutes(m: number) {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (m % 1_440 === 0) return plural(m / 1_440, "day");
  if (m % 60 === 0) return plural(m / 60, "hour");
  return plural(m, "minute");
}

export default async function AbandonedBags({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  const sp = await searchParams;
  const filter = FILTERS.find((f) => f.value === sp.filter)?.value ?? "open";
  const db = getDb();
  const [overview, rows, rules, whatsapp, views] = await Promise.all([
    recoveryOverview(db, 30),
    listAbandonedCarts(db, filter),
    getSetting(db, "recovery.abandoned_cart"),
    whatsappReady(db, "abandoned_cart"),
    listIntegrationViews(db),
  ]);
  const resend = views.find((v) => v.key === "resend")!;
  const smtp = views.find((v) => v.key === "smtp")!;
  const emailReady = (resend.enabled && resend.configured) || (smtp.enabled && smtp.configured);
  const rate = overview.reminded ? Math.round((overview.recovered / overview.reminded) * 100) : 0;
  const plan = [
    ...[...rules.emailDelaysMinutes].sort((a, b) => a - b).map((m) => `email after ${minutes(m)}`),
    ...(rules.whatsappEnabled && whatsapp ? [`WhatsApp after ${minutes(rules.whatsappDelayMinutes)}`] : []),
  ];
  return (
    <>
      <PageHeader
        title="Abandoned bags"
        description="Shoppers who typed their email at checkout but did not pay. Reminders stop as soon as they order or ask us to stop."
        action={
          <Link href="/admin/rules#Marketing" className={buttonClass("secondary")}>
            Reminder settings
          </Link>
        }
      />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-6 py-4 text-sm">
          {rules.enabled ? <Badge tone="success">Reminders on</Badge> : <Badge>Reminders off</Badge>}
          <span className="text-ink-soft">
            {plan.length ? `Sends ${plan.join(", then ")}.` : "No reminders set."}
          </span>
          {!emailReady ? (
            <span className="text-danger">
              No email provider is set up.{" "}
              <Link href="/admin/integrations" className="underline">
                Set one up
              </Link>
            </span>
          ) : null}
          {rules.whatsappEnabled && !whatsapp ? (
            <span className="text-muted">
              WhatsApp reminders need the WhatsApp integration and an approved template.{" "}
              <Link href="/admin/integrations#whatsapp" className="underline">
                Integrations
              </Link>
            </span>
          ) : null}
        </div>
      </Card>
      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-4">
        <Stat label="Abandoned, last 30 days" value={overview.abandoned} />
        <Stat label="Reminded" value={overview.reminded} />
        <Stat label="Recovered" value={overview.recovered} hint={`${rate}% of reminded bags`} />
        <Stat
          label="Recovered sales"
          value={formatMoney(overview.recoveredCents)}
          hint="Paid orders after a reminder"
        />
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/abandoned?filter=${f.value}`}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${filter === f.value ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {f.label}
          </Link>
        ))}
      </div>
      <Card>
        {rows.length ? (
          <DataTable
            head={[
              "Shopper",
              "Bag",
              "Value",
              "Last active",
              "Reminders",
              filter === "recovered" ? "Order" : "",
            ]}
          >
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-mist/60">
                <Td>
                  <div className="font-medium">{r.firstName || r.email}</div>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                    {r.firstName ? r.email : null}
                    {r.phone ? <span>{r.phone}</span> : null}
                    {r.whatsappOptIn ? <Badge>WhatsApp</Badge> : null}
                    {r.optOut ? <Badge tone="warning">Asked to stop</Badge> : null}
                  </div>
                </Td>
                <Td className="max-w-64 text-[13px]">
                  {r.items} item{r.items === 1 ? "" : "s"}
                  <div className="truncate text-[12px] text-muted">{r.summary}</div>
                </Td>
                <Td className="whitespace-nowrap">{formatMoney(r.valueCents)}</Td>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(r.lastActivityAt)}</Td>
                <Td className="text-[13px]">
                  {r.emailsSent || r.whatsappAt ? (
                    <>
                      {r.emailsSent ? `${r.emailsSent} email${r.emailsSent === 1 ? "" : "s"}` : ""}
                      {r.emailsSent && r.whatsappAt ? ", " : ""}
                      {r.whatsappAt ? "WhatsApp" : ""}
                      {r.lastSentAt ? (
                        <div className="text-[12px] text-muted">Last {formatDateTime(r.lastSentAt)}</div>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-muted">None yet</span>
                  )}
                </Td>
                <Td className="whitespace-nowrap text-[13px]">
                  {r.order ? (
                    <>
                      {r.order.number}
                      <div className="text-[12px] text-muted">
                        {formatMoney(r.order.totalCents)}
                        {r.order.paid ? "" : ", not paid"}
                      </div>
                    </>
                  ) : null}
                </Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="Nothing here yet">
            Bags appear here once a shopper types their email at checkout and leaves without paying.
          </EmptyState>
        )}
      </Card>
      <p className="mt-4 text-[13px] text-muted">
        Values are at today's list prices. A bag counts as recovered when the order was placed after a
        reminder.
      </p>
    </>
  );
}
