import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { DesignTabs } from "@/admin/design-tabs";
import { getDb } from "@/db/client";
import { ensureDefaultPages, listPages, pagePath } from "@/server/content/pages";
import { Field, Input } from "@/ui/form";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import { createPageAction } from "./actions";

export const metadata: Metadata = { title: "Design" };

const KIND = { home: "Home page", policy: "Policy", landing: "Page" } as const;

export default async function DesignPages() {
  const db = getDb();
  await db.transaction((tx) => ensureDefaultPages(tx));
  const pages = await listPages(db);
  return (
    <>
      <PageHeader
        title="Design"
        description="Build pages from designed sections. Edit a draft, preview it, then publish. Every published version is kept so you can go back."
      />
      <DesignTabs active="Pages" />
      <div className="space-y-6">
        <Card>
          <DataTable head={["Page", "Address", "Status", "Last published", ""]}>
            {pages.map((p) => (
              <tr key={p.id} className="hover:bg-mist/60">
                <Td>
                  <Link href={`/admin/design/pages/${p.id}`} className="font-medium hover:underline">
                    {p.title}
                  </Link>
                  <div className="text-[12px] text-muted">{KIND[p.kind]}</div>
                </Td>
                <Td className="text-muted">{pagePath(p)}</Td>
                <Td>
                  <span className="flex flex-wrap gap-1.5">
                    {p.published ? <Badge tone="success">Live</Badge> : <Badge>Not published</Badge>}
                    {p.published && p.hasDraftChanges ? <Badge tone="gold">Unpublished changes</Badge> : null}
                    {p.starterWording ? <Badge tone="warning">Starter wording: review</Badge> : null}
                  </span>
                </Td>
                <Td className="whitespace-nowrap text-muted">
                  {p.publishedAt ? formatDateTime(p.publishedAt) : ""}
                </Td>
                <Td className="text-right">
                  <Link href={`/admin/design/pages/${p.id}`} className="text-sm text-gold-deep">
                    Edit
                  </Link>
                </Td>
              </tr>
            ))}
          </DataTable>
        </Card>
        <Card>
          <CardHeader
            title="New page"
            description="For a campaign, an about page or a size guide. It starts empty and unpublished."
          />
          <ActionForm
            action={createPageAction}
            submitLabel="Create page"
            className="grid gap-4 px-6 py-5 sm:grid-cols-2"
          >
            <Field label="Title" htmlFor="title">
              <Input id="title" name="title" required maxLength={120} placeholder="Our story" />
            </Field>
            <Field label="Address" htmlFor="slug" help="Shown after /pages/. Leave empty to use the title.">
              <Input id="slug" name="slug" maxLength={80} placeholder="our-story" />
            </Field>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
