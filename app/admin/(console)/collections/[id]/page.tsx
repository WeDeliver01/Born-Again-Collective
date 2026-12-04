import { asc, eq, ne } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { KIND_LABELS } from "@/admin/labels";
import { getDb, schema } from "@/db/client";
import { Field, Input, Select, Textarea } from "@/ui/form";
import { mediaSrc } from "@/ui/media";
import { Card, PageHeader } from "@/ui/surface";
import { saveCollectionAction } from "../actions";

export const metadata: Metadata = { title: "Collection" };

export default async function CollectionEditor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const isNew = id === "new";
  if (!isNew && !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [c] = isNew
    ? [undefined]
    : await db.select().from(schema.collections).where(eq(schema.collections.id, id));
  if (!isNew && !c) notFound();
  const [products, members, media] = await Promise.all([
    db
      .select({
        id: schema.products.id,
        title: schema.products.title,
        kind: schema.products.kind,
        status: schema.products.status,
      })
      .from(schema.products)
      .where(ne(schema.products.status, "archived"))
      .orderBy(asc(schema.products.title)),
    c
      ? db.select().from(schema.collectionProducts).where(eq(schema.collectionProducts.collectionId, c.id))
      : Promise.resolve([]),
    c?.mediaId ? db.select().from(schema.media).where(eq(schema.media.id, c.mediaId)) : Promise.resolve([]),
  ]);
  const image = media[0];
  const memberIds = new Set(members.map((m) => m.productId));

  return (
    <>
      <PageHeader
        title={c?.title ?? "New collection"}
        description={c ? `/collections/${c.slug}` : undefined}
      />
      <Card>
        <div className="px-6 py-6">
          <ActionForm
            action={saveCollectionAction.bind(null, c?.id ?? null)}
            submitLabel={c ? "Save collection" : "Create collection"}
          >
            <input type="hidden" name="mediaId" value={c?.mediaId ?? ""} />
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field label="Title" htmlFor="title">
                <Input id="title" name="title" defaultValue={c?.title ?? ""} required />
              </Field>
              <Field label="Web address" htmlFor="slug" help="Leave blank to use the title.">
                <Input id="slug" name="slug" defaultValue={c?.slug ?? ""} />
              </Field>
              <Field label="Description" htmlFor="description" className="sm:col-span-2">
                <Textarea id="description" name="description" rows={3} defaultValue={c?.description ?? ""} />
              </Field>
              <Field label="Status" htmlFor="status">
                <Select id="status" name="status" defaultValue={c?.status ?? "draft"}>
                  <option value="draft">Draft</option>
                  <option value="active">Active</option>
                </Select>
              </Field>
              <Field label="Sort order" htmlFor="sortOrder">
                <Input id="sortOrder" name="sortOrder" inputMode="numeric" defaultValue={c?.sortOrder ?? 0} />
              </Field>
              <Field label="Banner image" htmlFor="image" className="sm:col-span-2">
                <div className="flex items-center gap-4">
                  {image ? (
                    // biome-ignore lint/performance/noImgElement: already resized
                    <img
                      src={mediaSrc(image, 320)}
                      alt=""
                      className="h-16 w-24 rounded-[var(--radius-sm)] object-cover"
                    />
                  ) : null}
                  <input id="image" name="image" type="file" accept="image/*" className="text-sm" />
                  {image ? (
                    <label className="flex items-center gap-2 text-[13px]">
                      <input type="checkbox" name="removeImage" /> Remove
                    </label>
                  ) : null}
                </div>
              </Field>
            </div>

            <fieldset className="space-y-4 border-t border-line pt-5">
              <legend className="mb-3 text-[13px] font-medium text-ink-soft">Which products</legend>
              <Select
                name="kind"
                defaultValue={c?.kind ?? "manual"}
                aria-label="Collection type"
                className="max-w-xs"
              >
                <option value="manual">Hand-picked</option>
                <option value="rule">Automatic, by type and tag</option>
              </Select>
              <div className="rounded-[var(--radius-md)] bg-mist p-4">
                <p className="mb-3 text-[13px] text-muted">
                  Automatic: products of these types, and with any of these tags.
                </p>
                <div className="flex flex-wrap gap-4">
                  {Object.entries(KIND_LABELS)
                    .filter(([k]) => k !== "addon")
                    .map(([k, l]) => (
                      <label key={k} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="ruleKind"
                          value={k}
                          defaultChecked={c?.rule.kinds?.includes(k)}
                          className="accent-ink"
                        />{" "}
                        {l}
                      </label>
                    ))}
                </div>
                <Input
                  name="ruleTags"
                  defaultValue={c?.rule.tags?.join(", ") ?? ""}
                  placeholder="Tags, comma separated"
                  className="mt-3"
                  aria-label="Tags"
                />
              </div>
              <div className="rounded-[var(--radius-md)] border border-line p-4">
                <p className="mb-3 text-[13px] text-muted">Hand-picked products:</p>
                <div className="grid grid-cols-1 max-h-80 gap-2 overflow-y-auto sm:grid-cols-2">
                  {products
                    .filter((p) => p.kind !== "addon")
                    .map((p) => (
                      <label key={p.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="product"
                          value={p.id}
                          defaultChecked={memberIds.has(p.id)}
                          className="accent-ink"
                        />
                        {p.title}
                        {p.status === "draft" ? (
                          <span className="text-[12px] text-muted">(draft)</span>
                        ) : null}
                      </label>
                    ))}
                </div>
              </div>
            </fieldset>

            <fieldset className="grid grid-cols-1 gap-5 border-t border-line pt-5 sm:grid-cols-2">
              <legend className="mb-3 text-[13px] font-medium text-ink-soft">Search engines</legend>
              <Field label="Page title" htmlFor="seoTitle">
                <Input id="seoTitle" name="seoTitle" defaultValue={c?.seoTitle ?? ""} maxLength={70} />
              </Field>
              <Field label="Description" htmlFor="seoDescription">
                <Input
                  id="seoDescription"
                  name="seoDescription"
                  defaultValue={c?.seoDescription ?? ""}
                  maxLength={170}
                />
              </Field>
            </fieldset>
          </ActionForm>
        </div>
      </Card>
    </>
  );
}
