import { asc, count, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { buttonClass } from "@/ui/button";
import { Badge, Card, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Collections" };

export default async function Collections() {
  const db = getDb();
  const rows = await db
    .select({ c: schema.collections, n: count(schema.collectionProducts.productId) })
    .from(schema.collections)
    .leftJoin(schema.collectionProducts, eq(schema.collectionProducts.collectionId, schema.collections.id))
    .groupBy(schema.collections.id)
    .orderBy(asc(schema.collections.sortOrder), asc(schema.collections.title));
  return (
    <>
      <PageHeader
        title="Collections"
        description="Groups of products shown together in the store, such as Baptism or New in."
        action={
          <Link href="/admin/collections/new" className={buttonClass()}>
            New collection
          </Link>
        }
      />
      <Card>
        {rows.length ? (
          <DataTable head={["Collection", "Type", "Products", "Status"]}>
            {rows.map(({ c, n }) => (
              <tr key={c.id}>
                <Td>
                  <Link href={`/admin/collections/${c.id}`} className="font-medium hover:underline">
                    {c.title}
                  </Link>
                  <div className="text-[12px] text-muted">/collections/{c.slug}</div>
                </Td>
                <Td>{c.kind === "rule" ? "Automatic" : "Hand-picked"}</Td>
                <Td>{c.kind === "rule" ? "By rule" : n}</Td>
                <Td>
                  <Badge tone={c.status === "active" ? "success" : "neutral"}>{c.status}</Badge>
                </Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No collections yet">
            Create one to group products on the shop page and menus.
          </EmptyState>
        )}
      </Card>
    </>
  );
}
