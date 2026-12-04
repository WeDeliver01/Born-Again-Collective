import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { getDb } from "@/db/client";
import { env } from "@/env";
import { recentNotifications, sampleVars } from "@/server/notifications/admin";
import { loadTemplate } from "@/server/notifications/email";
import { templateDef } from "@/server/notifications/templates";
import { getSetting } from "@/server/settings/service";
import { buttonClass } from "@/ui/button";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { resetTemplateAction, testTemplateAction } from "../actions";
import { NotificationLog } from "../log-table";
import { TemplateEditor } from "./template-editor";

export const metadata: Metadata = { title: "Edit email" };

export default async function EditTemplate({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!templateDef(key) || key === "test") notFound();
  const db = getDb();
  const [t, profile, log] = await Promise.all([
    loadTemplate(db, key),
    getSetting(db, "store.profile"),
    recentNotifications(db, key, 20),
  ]);
  const sample = sampleVars(env().APP_URL);
  return (
    <>
      <PageHeader
        title={t.def.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {t.customised ? <Badge tone="gold">Customised</Badge> : <Badge>Default wording</Badge>}
            {t.enabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>}
            {t.def.description}
          </span>
        }
        action={
          <Link href="/admin/notifications" className={buttonClass("secondary")}>
            All emails
          </Link>
        }
      />
      <div className="space-y-6">
        <TemplateEditor
          templateKey={key}
          subject={t.subject}
          body={t.body}
          enabled={t.enabled}
          variables={[
            ...t.def.variables.filter((v) => v !== "storeName" && v !== "supportEmail"),
            "storeName",
            "supportEmail",
          ]}
          defaults={{ subject: t.def.subject, body: t.def.body }}
          sample={{ ...sample, store: { name: profile.name, supportEmail: profile.supportEmail } }}
        />
        <Card>
          <CardHeader
            title="Test and reset"
            description={
              profile.supportEmail
                ? `A test sends the saved wording, filled with example details, to ${profile.supportEmail}.`
                : "Add a support email in Settings to send tests."
            }
          />
          <div className="flex flex-wrap gap-6 px-6 py-5">
            <ActionForm
              action={testTemplateAction.bind(null, key)}
              submitLabel="Send a test"
              variant="secondary"
            />
            <ActionForm
              action={resetTemplateAction.bind(null, key)}
              submitLabel="Reset to default"
              variant="danger"
              confirm="Replace your wording with the default?"
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Recently sent" />
          {log.length ? (
            <NotificationLog rows={log} showTemplate={false} />
          ) : (
            <EmptyState title="Not sent yet" />
          )}
        </Card>
      </div>
    </>
  );
}
