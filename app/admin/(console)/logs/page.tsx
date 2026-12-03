import { desc, lt } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb, schema } from "@/db/client";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/surface";
import { replayWebhookAction, retryJobAction } from "./actions";

export const metadata: Metadata = { title: "Logs" };

const tabs = [
  { key: "audit", label: "Audit trail" },
  { key: "events", label: "System events" },
  { key: "jobs", label: "Jobs" },
  { key: "webhooks", label: "Webhooks" },
  { key: "api", label: "Provider calls" },
  { key: "notifications", label: "Emails and WhatsApp" },
] as const;
type Tab = (typeof tabs)[number]["key"];

const PAGE = 50;

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-line text-[12px] text-muted">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-6 py-3 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i} className="align-top">
              {r.map((c, j) => (
                <td key={j} className="px-6 py-3">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-muted">None</span>;
  return (
    <details>
      <summary className="cursor-pointer text-gold-deep">View</summary>
      <pre className="mt-2 max-w-xl overflow-x-auto rounded-[var(--radius-sm)] bg-mist p-3 text-[12px]">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

async function load(
  tab: Tab,
  before?: number,
): Promise<{ rows: ReactNode[][]; head: string[]; lastId?: number }> {
  const db = getDb();
  switch (tab) {
    case "audit": {
      const t = schema.auditLog;
      const data = await db
        .select()
        .from(t)
        .where(before ? lt(t.id, before) : undefined)
        .orderBy(desc(t.id))
        .limit(PAGE);
      return {
        head: ["When", "Who", "Action", "Item", "Before", "After"],
        rows: data.map((r) => [
          formatDateTime(r.createdAt),
          r.actorEmail ?? "system",
          r.action,
          `${r.entityType}${r.entityId ? ` ${r.entityId}` : ""}`,
          <Json key="b" value={r.before} />,
          <Json key="a" value={r.after} />,
        ]),
        lastId: data.at(-1)?.id,
      };
    }
    case "events": {
      const t = schema.systemEvents;
      const data = await db
        .select()
        .from(t)
        .where(before ? lt(t.id, before) : undefined)
        .orderBy(desc(t.id))
        .limit(PAGE);
      return {
        head: ["When", "Level", "Source", "Message", "Details"],
        rows: data.map((r) => [
          formatDateTime(r.createdAt),
          <Badge
            key="l"
            tone={r.level === "error" ? "danger" : r.level === "warning" ? "warning" : "neutral"}
          >
            {r.level}
          </Badge>,
          r.source,
          r.message,
          <Json key="c" value={r.context} />,
        ]),
        lastId: data.at(-1)?.id,
      };
    }
    case "jobs": {
      const t = schema.jobs;
      const data = await db
        .select()
        .from(t)
        .where(before ? lt(t.id, before) : undefined)
        .orderBy(desc(t.id))
        .limit(PAGE);
      return {
        head: ["#", "Type", "Status", "Attempts", "Next run", "Last error", ""],
        rows: data.map((r) => [
          r.id,
          r.type,
          <Badge key="s" tone={r.status === "dead" ? "danger" : r.status === "done" ? "success" : "neutral"}>
            {r.status}
          </Badge>,
          `${r.attempts} / ${r.maxAttempts}`,
          r.status === "pending" ? formatDateTime(r.runAt) : "",
          r.lastError ? (
            <span key="e" className="text-danger">
              {r.lastError}
            </span>
          ) : (
            ""
          ),
          r.status === "dead" ? (
            <form key="r" action={retryJobAction}>
              <input type="hidden" name="id" value={r.id} />
              <button type="submit" className={buttonClass("secondary", "sm")}>
                Retry
              </button>
            </form>
          ) : null,
        ]),
        lastId: data.at(-1)?.id,
      };
    }
    case "webhooks": {
      const t = schema.webhookInbox;
      const data = await db
        .select()
        .from(t)
        .where(before ? lt(t.id, before) : undefined)
        .orderBy(desc(t.id))
        .limit(PAGE);
      return {
        head: ["Received", "Source", "Event", "Status", "From IP", "Detail", ""],
        rows: data.map((r) => [
          formatDateTime(r.receivedAt),
          r.source,
          r.eventId ?? "",
          <Badge
            key="s"
            tone={r.status === "processed" ? "success" : r.status === "received" ? "neutral" : "danger"}
          >
            {r.status}
          </Badge>,
          r.sourceIp ?? "",
          r.error ?? "",
          r.status === "failed" || r.status === "rejected" || r.status === "received" ? (
            <form key="r" action={replayWebhookAction}>
              <input type="hidden" name="id" value={r.id} />
              <button type="submit" className={buttonClass("secondary", "sm")}>
                Replay
              </button>
            </form>
          ) : null,
        ]),
        lastId: data.at(-1)?.id,
      };
    }
    case "api": {
      const t = schema.apiCallLog;
      const data = await db
        .select()
        .from(t)
        .where(before ? lt(t.id, before) : undefined)
        .orderBy(desc(t.id))
        .limit(PAGE);
      return {
        head: ["When", "Provider", "Operation", "Status", "Time", "Error"],
        rows: data.map((r) => [
          formatDateTime(r.createdAt),
          r.integration,
          r.operation,
          <Badge key="s" tone={r.ok ? "success" : "danger"}>
            {r.statusCode ?? "failed"}
          </Badge>,
          `${r.durationMs} ms`,
          r.error ?? "",
        ]),
        lastId: data.at(-1)?.id,
      };
    }
    case "notifications": {
      const t = schema.notificationsLog;
      const data = await db
        .select()
        .from(t)
        .where(before ? lt(t.id, before) : undefined)
        .orderBy(desc(t.id))
        .limit(PAGE);
      return {
        head: ["When", "Channel", "Template", "To", "Status", "Error"],
        rows: data.map((r) => [
          formatDateTime(r.createdAt),
          r.channel,
          r.template,
          r.recipient,
          <Badge
            key="s"
            tone={r.status === "sent" ? "success" : r.status === "failed" ? "danger" : "neutral"}
          >
            {r.status}
          </Badge>,
          r.error ?? "",
        ]),
        lastId: data.at(-1)?.id,
      };
    }
  }
}

export default async function LogsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; before?: string }>;
}) {
  const sp = await searchParams;
  const tab: Tab = tabs.some((t) => t.key === sp.tab) ? (sp.tab as Tab) : "audit";
  const before = sp.before && /^\d+$/.test(sp.before) ? Number(sp.before) : undefined;
  const { head, rows, lastId } = await load(tab, before);
  return (
    <>
      <PageHeader
        title="Logs"
        description="Everything the store and its admins have done, for troubleshooting and accountability."
      />
      <nav className="mb-4 flex flex-wrap gap-1 rounded-full bg-mist p-1" aria-label="Log type">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/admin/logs?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm transition",
              t.key === tab
                ? "bg-paper font-medium shadow-[var(--shadow-soft)]"
                : "text-ink-soft hover:text-ink",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <Card>{rows.length ? <Table head={head} rows={rows} /> : <EmptyState title="Nothing here yet" />}</Card>
      {rows.length === PAGE && lastId ? (
        <div className="mt-4 flex justify-end">
          <Link href={`/admin/logs?tab=${tab}&before=${lastId}`} className={buttonClass("secondary", "sm")}>
            Older
          </Link>
        </div>
      ) : null}
    </>
  );
}
