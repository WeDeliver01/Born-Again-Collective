import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { getDb } from "@/db/client";
import { listTemplates, recentNotifications } from "@/server/notifications/admin";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import { toggleTemplateAction } from "./actions";
import { NotificationLog } from "./log-table";

export const metadata: Metadata = { title: "Notifications" };

export default async function Notifications() {
  const db = getDb();
  const [templates, log] = await Promise.all([listTemplates(db), recentNotifications(db, undefined, 30)]);
  const groups = [
    { title: "Emails to customers", rows: templates.filter((t) => t.def.audience === "customer") },
    { title: "Emails to you", rows: templates.filter((t) => t.def.audience === "staff") },
  ];
  return (
    <>
      <PageHeader
        title="Notifications"
        description="The emails the store sends. Change the wording, switch an email off, or send yourself a test."
      />
      <div className="space-y-6">
        {groups.map((g) => (
          <Card key={g.title}>
            <CardHeader title={g.title} />
            <DataTable head={["Email", "When", "Wording", "Status", ""]}>
              {g.rows.map(({ def, enabled, customised, updatedAt }) => (
                <tr key={def.key} className="hover:bg-mist/60">
                  <Td>
                    <Link href={`/admin/notifications/${def.key}`} className="font-medium hover:underline">
                      {def.name}
                    </Link>
                  </Td>
                  <Td className="max-w-md text-muted">{def.description}</Td>
                  <Td className="whitespace-nowrap">
                    {customised ? (
                      <span title={updatedAt ? `Changed ${formatDateTime(updatedAt)}` : undefined}>
                        <Badge tone="gold">Customised</Badge>
                      </span>
                    ) : (
                      <span className="text-muted">Default</span>
                    )}
                  </Td>
                  <Td>{enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}</Td>
                  <Td className="text-right">
                    <ActionForm
                      action={toggleTemplateAction.bind(null, def.key, !enabled)}
                      submitLabel={enabled ? "Switch off" : "Switch on"}
                      variant="secondary"
                      confirm={
                        enabled && def.audience === "customer"
                          ? `Customers will stop receiving "${def.name}". Continue?`
                          : undefined
                      }
                    />
                  </Td>
                </tr>
              ))}
            </DataTable>
          </Card>
        ))}
        <Card>
          <CardHeader
            title="Recently sent"
            description="The last 30 emails. Failed sends are retried, except when no email provider is set up."
          />
          {log.length ? <NotificationLog rows={log} /> : <EmptyState title="Nothing sent yet" />}
        </Card>
      </div>
    </>
  );
}
