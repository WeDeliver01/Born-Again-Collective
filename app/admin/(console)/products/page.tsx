import { and, asc, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { KIND_LABELS } from "@/admin/labels";
import { getDb, schema } from "@/db/client";
import { buttonClass } from "@/ui/button";
import { Input, Select } from "@/ui/form";
import { formatMoney } from "@/ui/format";
import { mediaSrc } from "@/ui/media";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Products" };

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; kind?: string; status?: string }>;
}) {
  const sp = await searchParams;
  const db = getDb();
  const where: SQL[] = [];
  if (sp.q)
    where.push(
      or(
        ilike(schema.products.title, `%${sp.q}%`),
        sql`exists (select 1 from variants v where v.product_id = ${schema.products.id} and v.sku ilike ${`%${sp.q}%`})`,
      )!,
    );
  if (sp.kind && sp.kind in KIND_LABELS) where.push(eq(schema.products.kind, sp.kind as "standard"));
  if (sp.status === "draft" || sp.status === "active" || sp.status === "archived")
    where.push(eq(schema.products.status, sp.status));
  const products = await db
    .select()
    .from(schema.products)
    .where(and(...where))
    .orderBy(desc(schema.products.updatedAt))
    .limit(300);
  const ids = products.map((p) => p.id);
  const [vars, imgs] = ids.length
    ? await Promise.all([
        db
          .select()
          .from(schema.variants)
          .where(and(inArray(schema.variants.productId, ids), eq(schema.variants.active, true))),
        db
          .select({ productId: schema.productImages.productId, media: schema.media })
          .from(schema.productImages)
          .innerJoin(schema.media, eq(schema.media.id, schema.productImages.mediaId))
          .where(inArray(schema.productImages.productId, ids))
          .orderBy(asc(schema.productImages.position)),
      ])
    : [[], []];

  return (
    <>
      <PageHeader
        title="Products"
        description="Shirts, baptism shirts, gift boxes and the add-ons that go in them."
        action={
          <div className="flex gap-2">
            <Link href="/admin/products-export" className={buttonClass("secondary")} prefetch={false}>
              Export CSV
            </Link>
            <Link href="/admin/products/import" className={buttonClass("secondary")}>
              Import CSV
            </Link>
            <Link href="/admin/products/new" className={buttonClass("primary")}>
              New product
            </Link>
          </div>
        }
      />
      <form className="mb-4 flex flex-wrap gap-3">
        <Input name="q" defaultValue={sp.q} placeholder="Search title or SKU" className="max-w-xs" />
        <Select name="kind" defaultValue={sp.kind ?? ""} className="max-w-48" aria-label="Product type">
          <option value="">All types</option>
          {Object.entries(KIND_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select name="status" defaultValue={sp.status ?? ""} className="max-w-40" aria-label="Status">
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </Select>
        <button type="submit" className={buttonClass("secondary")}>
          Filter
        </button>
      </form>
      <Card>
        {products.length ? (
          <DataTable head={["", "Product", "Type", "Status", "Price", "Stock"]}>
            {products.map((p) => {
              const vs = vars.filter((v) => v.productId === p.id);
              const prices = vs.map((v) => v.priceCents);
              const tracked = vs.filter((v) => v.stockMode === "tracked");
              const stock = tracked.reduce((s, v) => s + v.onHand - v.reserved, 0);
              const img = imgs.find((i) => i.productId === p.id)?.media;
              return (
                <tr key={p.id} className="hover:bg-mist/50">
                  <Td className="w-16">
                    {img ? (
                      // biome-ignore lint/performance/noImgElement: thumbnails already resized
                      <img
                        src={mediaSrc(img, 320)}
                        alt=""
                        className="h-11 w-11 rounded-[var(--radius-sm)] object-cover"
                      />
                    ) : (
                      <div className="h-11 w-11 rounded-[var(--radius-sm)] bg-mist" />
                    )}
                  </Td>
                  <Td>
                    <Link href={`/admin/products/${p.id}`} className="font-medium hover:underline">
                      {p.title}
                    </Link>
                    <p className="text-[12px] text-muted">
                      {vs.length} variant{vs.length === 1 ? "" : "s"}
                    </p>
                  </Td>
                  <Td>{KIND_LABELS[p.kind]}</Td>
                  <Td>
                    <Badge
                      tone={p.status === "active" ? "success" : p.status === "draft" ? "neutral" : "warning"}
                    >
                      {p.status}
                    </Badge>
                  </Td>
                  <Td className="tabular-nums">
                    {prices.length
                      ? Math.min(...prices) === Math.max(...prices)
                        ? formatMoney(prices[0]!)
                        : `${formatMoney(Math.min(...prices))} to ${formatMoney(Math.max(...prices))}`
                      : "None"}
                  </Td>
                  <Td className="tabular-nums">
                    {tracked.length ? (
                      <span className={stock <= 0 ? "text-danger" : undefined}>{stock} available</span>
                    ) : (
                      <span className="text-muted">Not tracked</span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </DataTable>
        ) : (
          <EmptyState title="No products yet">Create your first product or import a CSV.</EmptyState>
        )}
      </Card>
    </>
  );
}
