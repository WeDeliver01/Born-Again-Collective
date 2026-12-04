import { asc, inArray } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { type PageSection, sectionMediaIds } from "@/content/sections";
import { getDb, schema } from "@/db/client";
import { STARTER_ACTOR } from "@/server/content/defaults";
import { draftDiffers, draftToken, getPage, pagePath, pageVersions } from "@/server/content/pages";
import { buttonClass } from "@/ui/button";
import { Field, Input } from "@/ui/form";
import { formatDateTime } from "@/ui/format";
import { mediaSrc } from "@/ui/media";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import {
  deletePageAction,
  restoreVersionAction,
  savePageMetaAction,
  unpublishPageAction,
} from "../../actions";
import { PageBuilder } from "./page-builder";

export const metadata: Metadata = { title: "Edit page" };

export default async function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const page = await getPage(db, id);
  if (!page) notFound();
  const draft = page.draft as PageSection[];
  const ids = sectionMediaIds(draft);
  const [versions, collections, media] = await Promise.all([
    pageVersions(db, id),
    db
      .select({ id: schema.collections.id, title: schema.collections.title })
      .from(schema.collections)
      .orderBy(asc(schema.collections.title)),
    ids.length ? db.select().from(schema.media).where(inArray(schema.media.id, ids)) : Promise.resolve([]),
  ]);
  const path = pagePath(page);
  const changed = draftDiffers(page);
  return (
    <>
      <PageHeader
        title={page.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {page.published ? <Badge tone="success">Live at {path}</Badge> : <Badge>Not published</Badge>}
            {page.published && changed ? <Badge tone="gold">Draft has unpublished changes</Badge> : null}
            {versions[0]?.actorEmail === STARTER_ACTOR ? (
              <Badge tone="warning">Starter wording: read it through before launch</Badge>
            ) : null}
          </span>
        }
        action={
          <div className="flex gap-2">
            {page.published ? (
              <Link href={path} target="_blank" className={buttonClass("secondary")}>
                View live
              </Link>
            ) : null}
            <Link href="/admin/design" className={buttonClass("secondary")}>
              All pages
            </Link>
          </div>
        }
      />
      <div className="space-y-6">
        <PageBuilder
          pageId={page.id}
          initialSections={draft}
          token={draftToken(page.draft)}
          collections={collections}
          thumbs={Object.fromEntries(media.map((m) => [m.id, mediaSrc(m, 320)]))}
          livePath={path}
        />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Page details"
              description="The title and description search engines and link previews show."
            />
            <ActionForm action={savePageMetaAction.bind(null, page.id)} className="space-y-4 px-6 py-5">
              <Field label="Title" htmlFor="title">
                <Input id="title" name="title" defaultValue={page.title} maxLength={120} />
              </Field>
              {page.kind === "landing" ? (
                <Field label="Address" htmlFor="slug" help={`The page is at /pages/${page.slug}`}>
                  <Input id="slug" name="slug" defaultValue={page.slug} maxLength={80} />
                </Field>
              ) : (
                <input type="hidden" name="slug" value={page.slug} />
              )}
              <Field
                label="Search title (optional)"
                htmlFor="seoTitle"
                help="Up to 70 characters. The title is used when empty."
              >
                <Input id="seoTitle" name="seoTitle" defaultValue={page.seoTitle} maxLength={70} />
              </Field>
              <Field label="Search description" htmlFor="seoDescription" help="Up to 170 characters.">
                <Input
                  id="seoDescription"
                  name="seoDescription"
                  defaultValue={page.seoDescription}
                  maxLength={170}
                />
              </Field>
            </ActionForm>
          </Card>
          <Card>
            <CardHeader
              title="Published versions"
              description="Load an earlier version into the draft, check it in preview, then publish to go back to it."
            />
            {versions.length ? (
              <ul className="max-h-96 divide-y divide-line overflow-auto">
                {versions.map((v, i) => (
                  <li key={v.id} className="flex items-center gap-3 px-6 py-3 text-sm">
                    <span className="flex-1">
                      {formatDateTime(v.createdAt)}
                      <span className="block text-[12px] text-muted">
                        {v.actorEmail === STARTER_ACTOR ? "Starter wording" : (v.actorEmail ?? "")}
                        {i === 0 && page.published ? " · live now" : ""}
                      </span>
                    </span>
                    <ActionForm
                      action={restoreVersionAction.bind(null, page.id, v.id)}
                      submitLabel="Load into draft"
                      variant="secondary"
                      confirm="Replace the current draft with this version? Unsaved edits are lost."
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-6 py-8 text-sm text-muted">Nothing published yet.</p>
            )}
          </Card>
        </div>
        {page.kind !== "policy" && (page.published || page.kind === "landing") ? (
          <Card>
            <CardHeader title="Take offline" />
            <div className="flex flex-wrap gap-6 px-6 py-5">
              {page.published ? (
                <ActionForm
                  action={unpublishPageAction.bind(null, page.id)}
                  submitLabel="Unpublish"
                  variant="secondary"
                  confirm={
                    page.kind === "home"
                      ? "The built-in home page shows instead. Continue?"
                      : "Customers will no longer see this page. Continue?"
                  }
                />
              ) : null}
              {page.kind === "landing" ? (
                <ActionForm
                  action={deletePageAction.bind(null, page.id)}
                  submitLabel="Delete page"
                  variant="danger"
                  confirm="Delete this page and its versions? This cannot be undone."
                />
              ) : null}
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
