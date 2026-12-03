import { desc } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { getDb, schema } from "@/db/client";
import { getSetting } from "@/server/settings/service";
import { buttonClass } from "@/ui/button";
import { formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";

export const metadata: Metadata = { title: "Promotions" };

function describe(c: typeof schema.coupons.$inferSelect) {
  if (c.type === "percent") return `${c.value}% off`;
  if (c.type === "fixed") return `${formatMoney(c.value)} off`;
  return "Free delivery";
}

export default async function Promotions() {
  const db = getDb();
  const [coupons, free] = await Promise.all([
    db.select().from(schema.coupons).orderBy(desc(schema.coupons.createdAt)),
    getSetting(db, "shipping.free_threshold"),
  ]);
  const now = new Date();
  return (
    <>
      <PageHeader
        title="Promotions"
        description="Discount codes customers enter in their bag."
        action={
          <Link href="/admin/promotions/new" className={buttonClass()}>
            New code
          </Link>
        }
      />
      <Card className="mb-6">
        <CardHeader
          title="Free delivery threshold"
          description={free.enabled ? `On: free delivery from ${formatMoney(free.thresholdCents)}.` : "Off."}
          action={
            <Link href="/admin/rules#shipping.free_threshold" className="text-sm underline">
              Change in Business rules
            </Link>
          }
        />
      </Card>
      <Card>
        {coupons.length ? (
          <DataTable head={["Code", "Discount", "Used", "Valid", "Status"]}>
            {coupons.map((c) => {
              const expired = c.endsAt && c.endsAt < now;
              const used = c.usageLimit !== null && c.timesUsed >= c.usageLimit;
              return (
                <tr key={c.id}>
                  <Td>
                    <Link
                      href={`/admin/promotions/${c.id}`}
                      className="font-mono font-medium hover:underline"
                    >
                      {c.code}
                    </Link>
                    {c.description ? <div className="text-[12px] text-muted">{c.description}</div> : null}
                  </Td>
                  <Td>
                    {describe(c)}
                    {c.minSubtotalCents ? (
                      <div className="text-[12px] text-muted">over {formatMoney(c.minSubtotalCents)}</div>
                    ) : null}
                  </Td>
                  <Td>
                    {c.timesUsed}
                    {c.usageLimit ? ` of ${c.usageLimit}` : ""}
                  </Td>
                  <Td className="text-[13px] text-muted">
                    {c.startsAt ? c.startsAt.toLocaleDateString("en-ZA") : "Now"} to{" "}
                    {c.endsAt ? c.endsAt.toLocaleDateString("en-ZA") : "no end"}
                  </Td>
                  <Td>
                    <Badge tone={!c.active || expired || used ? "neutral" : "success"}>
                      {!c.active ? "Off" : expired ? "Expired" : used ? "Used up" : "Active"}
                    </Badge>
                  </Td>
                </tr>
              );
            })}
          </DataTable>
        ) : (
          <EmptyState title="No discount codes yet">
            Create one for a launch, a church group or a thank-you.
          </EmptyState>
        )}
      </Card>
    </>
  );
}
