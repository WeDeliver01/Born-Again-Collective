import { and, asc, eq, ne } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { KIND_LABELS, STOCK_MODE_LABELS } from "@/admin/labels";
import { getDb, schema } from "@/db/client";
import { centsToRands } from "@/server/settings/fields";
import { buttonClass } from "@/ui/button";
import { Field, Input, Select, Textarea, Toggle } from "@/ui/form";
import { mediaSrc } from "@/ui/media";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import {
  saveBasicsAction,
  saveGiftBoxAction,
  saveImagesAction,
  saveOptionsAction,
  savePriceBreaksAction,
  saveProductCollectionsAction,
  saveQuotesAction,
  saveVariantsAction,
  uploadImagesAction,
} from "../actions";

export const metadata: Metadata = { title: "Edit product" };

const rands = (c: number | null | undefined) => (c === null || c === undefined ? "" : centsToRands(c));

export default async function EditProduct({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [p] = await db.select().from(schema.products).where(eq(schema.products.id, id));
  if (!p) notFound();
  const T = schema;
  const [
    options,
    variants,
    images,
    breaks,
    quotes,
    boxItems,
    addonLinks,
    addonProducts,
    guides,
    collections,
    inCollections,
  ] = await Promise.all([
    db
      .select()
      .from(T.productOptions)
      .where(eq(T.productOptions.productId, id))
      .orderBy(asc(T.productOptions.position)),
    db.select().from(T.variants).where(eq(T.variants.productId, id)).orderBy(asc(T.variants.position)),
    db
      .select({ img: T.productImages, media: T.media })
      .from(T.productImages)
      .innerJoin(T.media, eq(T.media.id, T.productImages.mediaId))
      .where(eq(T.productImages.productId, id))
      .orderBy(asc(T.productImages.position)),
    db.select().from(T.priceBreaks).where(eq(T.priceBreaks.productId, id)).orderBy(asc(T.priceBreaks.minQty)),
    db
      .select()
      .from(T.baptismQuotes)
      .where(eq(T.baptismQuotes.productId, id))
      .orderBy(asc(T.baptismQuotes.position)),
    db
      .select()
      .from(T.giftBoxItems)
      .where(eq(T.giftBoxItems.productId, id))
      .orderBy(asc(T.giftBoxItems.position)),
    db.select().from(T.productAddons).where(eq(T.productAddons.productId, id)),
    db
      .select()
      .from(T.products)
      .where(and(eq(T.products.kind, "addon"), ne(T.products.status, "archived")))
      .orderBy(asc(T.products.title)),
    db.select().from(T.sizeGuides).orderBy(asc(T.sizeGuides.name)),
    db.select().from(T.collections).where(eq(T.collections.kind, "manual")).orderBy(asc(T.collections.title)),
    db.select().from(T.collectionProducts).where(eq(T.collectionProducts.productId, id)),
  ]);
  const optionValues = options.flatMap((o) => o.values);
  const quoteRows = [...quotes, ...Array.from({ length: Math.max(2, 6 - quotes.length) }, () => null)];

  return (
    <>
      <PageHeader
        title={p.title}
        description={
          <span className="flex items-center gap-2">
            {KIND_LABELS[p.kind]}{" "}
            <Badge tone={p.status === "active" ? "success" : "neutral"}>{p.status}</Badge>
          </span>
        }
        action={
          p.status === "active" ? (
            <Link href={`/products/${p.slug}`} className={buttonClass("secondary")} target="_blank">
              View in store
            </Link>
          ) : null
        }
      />
      <div className="space-y-6">
        <Card>
          <CardHeader title="Details" />
          <div className="px-6 py-6">
            <ActionForm action={saveBasicsAction.bind(null, id)}>
              <input type="hidden" name="kind" value={p.kind} />
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <Field label="Title" htmlFor="title">
                  <Input id="title" name="title" defaultValue={p.title} required />
                </Field>
                <Field label="Web address" htmlFor="slug" help={`/products/${p.slug}`}>
                  <Input id="slug" name="slug" defaultValue={p.slug} />
                </Field>
                <Field label="Subtitle" htmlFor="subtitle" className="sm:col-span-2">
                  <Input id="subtitle" name="subtitle" defaultValue={p.subtitle} maxLength={160} />
                </Field>
                <Field
                  label="Description"
                  htmlFor="description"
                  className="sm:col-span-2"
                  help="Blank lines start a new paragraph."
                >
                  <Textarea id="description" name="description" defaultValue={p.description} rows={6} />
                </Field>
                <Field label="Status" htmlFor="status" help="Active products are visible in the store.">
                  <Select id="status" name="status" defaultValue={p.status}>
                    <option value="draft">Draft</option>
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </Select>
                </Field>
                <Field
                  label="Tags"
                  htmlFor="tags"
                  help="Comma separated. Used by rule-based collections and search."
                >
                  <Input id="tags" name="tags" defaultValue={p.tags.join(", ")} />
                </Field>
                <Field
                  label="Size guide"
                  htmlFor="sizeGuideId"
                  help={
                    <Link href="/admin/products/size-guides" className="underline">
                      Manage size guides
                    </Link>
                  }
                >
                  <Select id="sizeGuideId" name="sizeGuideId" defaultValue={p.sizeGuideId ?? ""}>
                    <option value="">None</option>
                    {guides.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Sort order" htmlFor="sortOrder" help="Lower numbers show first.">
                  <Input id="sortOrder" name="sortOrder" inputMode="numeric" defaultValue={p.sortOrder} />
                </Field>
                <div className="sm:col-span-2">
                  <Toggle name="featured" defaultChecked={p.featured} label="Feature on the home page" />
                </div>
              </div>
              <fieldset className="grid grid-cols-1 gap-5 border-t border-line pt-5 sm:grid-cols-4">
                <legend className="mb-3 text-[13px] font-medium text-ink-soft">
                  Packed size and weight, for courier quotes
                </legend>
                <Field label="Weight (g)" htmlFor="weightGrams">
                  <Input
                    id="weightGrams"
                    name="weightGrams"
                    inputMode="numeric"
                    defaultValue={p.weightGrams}
                  />
                </Field>
                <Field label="Length (mm)" htmlFor="lengthMm">
                  <Input id="lengthMm" name="lengthMm" inputMode="numeric" defaultValue={p.lengthMm} />
                </Field>
                <Field label="Width (mm)" htmlFor="widthMm">
                  <Input id="widthMm" name="widthMm" inputMode="numeric" defaultValue={p.widthMm} />
                </Field>
                <Field label="Height (mm)" htmlFor="heightMm">
                  <Input id="heightMm" name="heightMm" inputMode="numeric" defaultValue={p.heightMm} />
                </Field>
              </fieldset>
              <fieldset className="grid grid-cols-1 gap-5 border-t border-line pt-5 sm:grid-cols-2">
                <legend className="mb-3 text-[13px] font-medium text-ink-soft">Search engines</legend>
                <Field
                  label="Page title"
                  htmlFor="seoTitle"
                  help="Up to 70 characters. Leave blank to use the product title."
                >
                  <Input id="seoTitle" name="seoTitle" defaultValue={p.seoTitle} maxLength={70} />
                </Field>
                <Field label="Description" htmlFor="seoDescription" help="Up to 170 characters.">
                  <Input
                    id="seoDescription"
                    name="seoDescription"
                    defaultValue={p.seoDescription}
                    maxLength={170}
                  />
                </Field>
              </fieldset>
            </ActionForm>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Photos"
            description="The first photo is the main one. Link a photo to a colour to show it when that colour is chosen."
          />
          <div className="space-y-6 px-6 py-6">
            <ActionForm action={uploadImagesAction.bind(null, id)} submitLabel="Upload">
              <input name="images" type="file" accept="image/*" multiple className="block text-sm" />
            </ActionForm>
            {images.length ? (
              <ActionForm action={saveImagesAction.bind(null, id)} submitLabel="Save photos">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {images.map(({ img, media }) => (
                    <div key={img.id} className="space-y-2 rounded-[var(--radius-md)] border border-line p-3">
                      <input type="hidden" name="imageId" value={img.id} />
                      {/* biome-ignore lint/performance/noImgElement: already resized */}
                      <img
                        src={mediaSrc(media, 640)}
                        alt={img.alt}
                        className="aspect-square w-full rounded-[var(--radius-sm)] object-cover"
                      />
                      <Input
                        name={`${img.id}.alt`}
                        defaultValue={img.alt}
                        placeholder="Describe the photo"
                        aria-label="Photo description"
                      />
                      <div className="flex gap-2">
                        <Input
                          name={`${img.id}.position`}
                          defaultValue={img.position}
                          inputMode="numeric"
                          aria-label="Order"
                          className="w-20"
                        />
                        <Select
                          name={`${img.id}.optionValue`}
                          defaultValue={img.optionValue ?? ""}
                          aria-label="Show for option"
                        >
                          <option value="">All options</option>
                          {optionValues.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <label className="flex items-center gap-2 text-[13px] text-danger">
                        <input type="checkbox" name={`${img.id}.remove`} /> Remove
                      </label>
                    </div>
                  ))}
                </div>
              </ActionForm>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Options"
            description="For example Size: S, M, L, XL and Colour: Black, White. Up to three options."
          />
          <div className="px-6 py-6">
            <ActionForm action={saveOptionsAction.bind(null, id)} submitLabel="Save options">
              {[0, 1, 2].map((i) => (
                <div key={i} className="grid grid-cols-1 gap-3 sm:grid-cols-[200px_1fr]">
                  <Input
                    name={`opt${i}.name`}
                    defaultValue={options[i]?.name ?? ""}
                    placeholder={i === 0 ? "Size" : i === 1 ? "Colour" : "Option name"}
                    aria-label={`Option ${i + 1} name`}
                  />
                  <Input
                    name={`opt${i}.values`}
                    defaultValue={options[i]?.values.join(", ") ?? ""}
                    placeholder="Values, comma separated"
                    aria-label={`Option ${i + 1} values`}
                  />
                </div>
              ))}
            </ActionForm>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Variants, prices and stock"
            description={
              <>
                Change stock in{" "}
                <Link href={`/admin/inventory?q=${encodeURIComponent(p.title)}`} className="underline">
                  Inventory
                </Link>{" "}
                so every change is recorded.
              </>
            }
          />
          <ActionForm
            action={saveVariantsAction.bind(null, id)}
            submitLabel="Save variants"
            className="pb-6 [&>div:last-child]:px-6"
          >
            <DataTable
              head={[
                "Variant",
                "SKU",
                "Price (R)",
                "Was (R)",
                "Stock",
                "Lead days",
                "Weight g",
                "Alert at",
                "On",
              ]}
            >
              {variants.map((v) => (
                <tr key={v.id} className={v.active ? undefined : "opacity-50"}>
                  <Td className="whitespace-nowrap font-medium">
                    <input type="hidden" name="variantId" value={v.id} />
                    {v.title}
                  </Td>
                  <Td>
                    <Input name={`${v.id}.sku`} defaultValue={v.sku} className="h-9 w-36" aria-label="SKU" />
                  </Td>
                  <Td>
                    <Input
                      name={`${v.id}.price`}
                      defaultValue={rands(v.priceCents)}
                      inputMode="decimal"
                      className="h-9 w-24"
                      aria-label="Price"
                    />
                  </Td>
                  <Td>
                    <Input
                      name={`${v.id}.compareAt`}
                      defaultValue={rands(v.compareAtCents)}
                      inputMode="decimal"
                      className="h-9 w-24"
                      aria-label="Was price"
                    />
                  </Td>
                  <Td>
                    <Select
                      name={`${v.id}.stockMode`}
                      defaultValue={v.stockMode}
                      className="h-9 w-40"
                      aria-label="Stock mode"
                    >
                      {Object.entries(STOCK_MODE_LABELS).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </Select>
                    {v.stockMode === "tracked" ? (
                      <p className="mt-1 text-[12px] text-muted">
                        {v.onHand} on hand, {v.reserved} reserved
                      </p>
                    ) : null}
                  </Td>
                  <Td>
                    <Input
                      name={`${v.id}.leadTimeDays`}
                      defaultValue={v.leadTimeDays}
                      inputMode="numeric"
                      className="h-9 w-16"
                      aria-label="Lead time days"
                    />
                  </Td>
                  <Td>
                    <Input
                      name={`${v.id}.weightGrams`}
                      defaultValue={v.weightGrams ?? ""}
                      inputMode="numeric"
                      className="h-9 w-20"
                      placeholder={String(p.weightGrams)}
                      aria-label="Weight"
                    />
                  </Td>
                  <Td>
                    <Input
                      name={`${v.id}.lowStock`}
                      defaultValue={v.lowStockThreshold ?? ""}
                      inputMode="numeric"
                      className="h-9 w-16"
                      aria-label="Low stock alert"
                    />
                  </Td>
                  <Td>
                    <input
                      type="checkbox"
                      name={`${v.id}.active`}
                      defaultChecked={v.active}
                      aria-label="Variant on"
                      className="accent-ink"
                    />
                  </Td>
                </tr>
              ))}
            </DataTable>
          </ActionForm>
        </Card>

        {p.kind !== "addon" ? (
          <Card>
            <CardHeader
              title="Quantity pricing"
              description="For churches and groups: the price per item when this many or more are ordered, across all sizes."
            />
            <div className="px-6 py-6">
              <ActionForm action={savePriceBreaksAction.bind(null, id)} submitLabel="Save quantity pricing">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="flex items-center gap-3 text-sm">
                    <Input
                      name={`break${i}.qty`}
                      defaultValue={breaks[i]?.minQty ?? ""}
                      inputMode="numeric"
                      placeholder="10"
                      className="w-24"
                      aria-label="From quantity"
                    />
                    <span className="text-muted">or more at R</span>
                    <Input
                      name={`break${i}.price`}
                      defaultValue={rands(breaks[i]?.unitPriceCents)}
                      inputMode="decimal"
                      placeholder="300.00"
                      className="w-32"
                      aria-label="Unit price"
                    />
                    <span className="text-muted">each</span>
                  </div>
                ))}
              </ActionForm>
            </div>
          </Card>
        ) : null}

        {p.kind === "baptism" ? (
          <Card>
            <CardHeader
              title="Baptism quotes"
              description="Customers choose one of these and enter their baptism date. At least two are needed to publish."
            />
            <div className="px-6 py-6">
              <ActionForm action={saveQuotesAction.bind(null, id)} submitLabel="Save quotes">
                <input type="hidden" name="quoteCount" value={quoteRows.length} />
                {quoteRows.map((q, i) => (
                  <div key={q?.id ?? `new${i}`} className="flex items-center gap-3">
                    <input type="hidden" name={`quote${i}.id`} value={q?.id ?? ""} />
                    <Input
                      name={`quote${i}.text`}
                      defaultValue={q?.text ?? ""}
                      maxLength={160}
                      placeholder="Quote as printed"
                      aria-label={`Quote ${i + 1}`}
                    />
                    <label className="flex items-center gap-1.5 text-[13px] whitespace-nowrap">
                      <input
                        type="checkbox"
                        name={`quote${i}.active`}
                        defaultChecked={q?.active ?? true}
                        className="accent-ink"
                      />{" "}
                      Offered
                    </label>
                  </div>
                ))}
              </ActionForm>
            </div>
          </Card>
        ) : null}

        {p.kind === "gift_box" ? (
          <Card>
            <CardHeader
              title="What's in the box"
              description="Shown to customers and printed on the packing slip. Add-ons are extras customers can pay to include."
            />
            <div className="px-6 py-6">
              <ActionForm action={saveGiftBoxAction.bind(null, id)} submitLabel="Save box">
                <div className="space-y-2">
                  {Array.from({ length: 10 }, (_, i) => (
                    <div key={i} className="flex gap-3">
                      <Input
                        name={`item${i}.qty`}
                        defaultValue={boxItems[i]?.quantity ?? 1}
                        inputMode="numeric"
                        className="w-16"
                        aria-label="Quantity"
                      />
                      <Input
                        name={`item${i}.label`}
                        defaultValue={boxItems[i]?.label ?? ""}
                        placeholder={i === 0 ? "Leather journal" : ""}
                        aria-label={`Item ${i + 1}`}
                      />
                    </div>
                  ))}
                </div>
                <fieldset className="border-t border-line pt-5">
                  <legend className="mb-3 text-[13px] font-medium text-ink-soft">Paid add-ons</legend>
                  {addonProducts.length ? (
                    <div className="space-y-2">
                      {addonProducts.map((a) => {
                        const link = addonLinks.find((l) => l.addonProductId === a.id);
                        return (
                          <div key={a.id} className="flex items-center gap-3 text-sm">
                            <label className="flex flex-1 items-center gap-2">
                              <input
                                type="checkbox"
                                name="addon"
                                value={a.id}
                                defaultChecked={Boolean(link)}
                                className="accent-ink"
                              />{" "}
                              {a.title}
                              {a.status !== "active" ? <Badge>draft</Badge> : null}
                            </label>
                            <span className="text-muted">up to</span>
                            <Input
                              name={`addonMax.${a.id}`}
                              defaultValue={link?.maxQuantity ?? 5}
                              inputMode="numeric"
                              className="h-9 w-16"
                              aria-label="Max quantity"
                            />
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-sm text-muted">
                      No add-on products yet.{" "}
                      <Link href="/admin/products/new" className="underline">
                        Create one
                      </Link>{" "}
                      with the type Add-on.
                    </p>
                  )}
                </fieldset>
              </ActionForm>
            </div>
          </Card>
        ) : null}

        {collections.length ? (
          <Card>
            <CardHeader
              title="Collections"
              description="Hand-picked collections this product appears in. Rule-based collections pick products by type or tag."
            />
            <div className="px-6 py-6">
              <ActionForm action={saveProductCollectionsAction.bind(null, id)} submitLabel="Save collections">
                <div className="flex flex-wrap gap-5">
                  {collections.map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="collection"
                        value={c.id}
                        defaultChecked={inCollections.some((x) => x.collectionId === c.id)}
                        className="accent-ink"
                      />
                      {c.title}
                    </label>
                  ))}
                </div>
              </ActionForm>
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
