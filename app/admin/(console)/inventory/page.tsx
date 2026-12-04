import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { getDb, schema } from "@/db/client";
import { getSetting } from "@/server/settings/service";
import { Input, Select } from "@/ui/form";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import { adjustStockAction } from "./actions";

export const metadata: Metadata = { title: "Inventory" };

const T = schema;

export default async function Inventory({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; low?: string }>;
}) {
  const { q = "", low } = await searchParams;
  const db = getDb();
  const defaults = await getSetting(db, "inventory.defaults");
  const threshold = sql<number>`coalesce(${T.variants.lowStockThreshold}, ${defaults.lowStockThreshold})`;
  const conds = [
    eq(T.variants.stockMode, "tracked"),
    eq(T.variants.active, true),
    sql`${T.products.status} <> 'archived'`,
  ];
  if (q) conds.push(or(ilike(T.products.title, `%${q}%`), ilike(T.variants.sku, `%${q}%`))!);
  if (low) conds.push(sql`${T.variants.onHand} - ${T.variants.reserved} <= ${threshold}`);
  const [rows, movements] = await Promise.all([
    db
      .select({ v: T.variants, productTitle: T.products.title, productId: T.products.id, threshold })
      .from(T.variants)
      .innerJoin(T.products, eq(T.products.id, T.variants.productId))
      .where(and(...conds))
      .orderBy(asc(T.products.title), asc(T.variants.position))
      .limit(300),
    db
      .select({ m: T.inventoryMovements, sku: T.variants.sku, productTitle: T.products.title })
      .from(T.inventoryMovements)
      .innerJoin(T.variants, eq(T.variants.id, T.inventoryMovements.variantId))
      .innerJoin(T.products, eq(T.products.id, T.variants.productId))
      .orderBy(desc(T.inventoryMovements.createdAt))
      .limit(50),
  ]);

  return (
    <>
      <PageHeader
        title="Inventory"
        description="Stock for variants you track. Made-to-order and untracked items are not listed."
      />
      <form className="mb-5 flex flex-wrap items-center gap-3" method="get">
        <Input
          name="q"
          defaultValue={q}
          placeholder="Search product or SKU"
          className="max-w-xs"
          aria-label="Search"
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="low" value="1" defaultChecked={Boolean(low)} className="accent-ink" />{" "}
          Low stock only
        </label>
        <button type="submit" className="text-sm underline">
          Filter
        </button>
      </form>
      <Card>
        {rows.length ? (
          <DataTable head={["Product", "SKU", "On hand", "Reserved", "Available", "Change stock"]}>
            {rows.map(({ v, productTitle, productId, threshold: t }) => {
              const available = v.onHand - v.reserved;
              return (
                <tr key={v.id}>
                  <Td>
                    <Link href={`/admin/products/${productId}`} className="font-medium hover:underline">
                      {productTitle}
                    </Link>
                    <div className="text-[12px] text-muted">{v.title}</div>
                  </Td>
                  <Td className="font-mono text-[12px]">{v.sku}</Td>
                  <Td>{v.onHand}</Td>
                  <Td>{v.reserved}</Td>
                  <Td>
                    {available <= 0 ? (
                      <Badge tone="danger">{available}</Badge>
                    ) : available <= Number(t) ? (
                      <Badge tone="warning">{available}</Badge>
                    ) : (
                      available
                    )}
                  </Td>
                  <Td>
                    <ActionForm
                      action={adjustStockAction.bind(null, v.id)}
                      submitLabel="Apply"
                      variant="secondary"
                      className="flex flex-wrap items-center gap-2 space-y-0 [&>div]:gap-2"
                    >
                      <Select name="mode" className="h-9 w-24" aria-label="Mode">
                        <option value="add">Add</option>
                        <option value="set">Set to</option>
                      </Select>
                      <Input
                        name="quantity"
                        inputMode="numeric"
                        className="h-9 w-20"
                        placeholder="0"
                        aria-label="Quantity"
                      />
                      <Select name="reason" className="h-9 w-32" aria-label="Reason">
                        <option value="received">Received</option>
                        <option value="adjusted">Adjusted</option>
                        <option value="correction">Count correction</option>
                      </Select>
                      <Input name="note" className="h-9 w-40" placeholder="Note" aria-label="Note" />
                    </ActionForm>
                  </Td>
                </tr>
              );
            })}
          </DataTable>
        ) : (
          <EmptyState title={low ? "Nothing is low on stock" : "No tracked variants"}>
            Set a variant's stock to Tracked on its product page.
          </EmptyState>
        )}
      </Card>
      <Card className="mt-6">
        <CardHeader title="Recent stock changes" />
        {movements.length ? (
          <DataTable head={["When", "Product", "Change", "After", "Reason", "By"]}>
            {movements.map(({ m, sku, productTitle }) => (
              <tr key={m.id}>
                <Td className="whitespace-nowrap text-muted">{formatDateTime(m.createdAt)}</Td>
                <Td>
                  {productTitle} <span className="font-mono text-[12px] text-muted">{sku}</span>
                </Td>
                <Td className={m.delta < 0 ? "text-danger" : "text-success"}>
                  {m.delta > 0 ? `+${m.delta}` : m.delta}
                </Td>
                <Td>{m.onHandAfter}</Td>
                <Td>
                  {m.reason}
                  {m.note ? <div className="text-[12px] text-muted">{m.note}</div> : null}
                </Td>
                <Td className="text-muted">{m.actorEmail ?? "system"}</Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No stock changes yet" />
        )}
      </Card>
    </>
  );
}
