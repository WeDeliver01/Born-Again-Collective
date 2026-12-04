import { asc, eq, ne } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/admin/action-form";
import { getDb, schema } from "@/db/client";
import { centsToRands } from "@/server/settings/fields";
import { Field, Input, Select, Toggle } from "@/ui/form";
import { Card, PageHeader } from "@/ui/surface";
import { saveCouponAction } from "../actions";

export const metadata: Metadata = { title: "Discount code" };

const day = (d: Date | null) => (d ? new Date(d.getTime() + 2 * 3_600_000).toISOString().slice(0, 10) : "");

export default async function CouponEditor({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const isNew = id === "new";
  if (!isNew && !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [c] = isNew ? [undefined] : await db.select().from(schema.coupons).where(eq(schema.coupons.id, id));
  if (!isNew && !c) notFound();
  const [products, collections] = await Promise.all([
    db
      .select({ id: schema.products.id, title: schema.products.title })
      .from(schema.products)
      .where(ne(schema.products.status, "archived"))
      .orderBy(asc(schema.products.title)),
    db
      .select({ id: schema.collections.id, title: schema.collections.title })
      .from(schema.collections)
      .orderBy(asc(schema.collections.title)),
  ]);
  return (
    <>
      <PageHeader
        title={c?.code ?? "New discount code"}
        description={c ? `Used ${c.timesUsed} times` : undefined}
      />
      <Card>
        <div className="px-6 py-6">
          <ActionForm
            action={saveCouponAction.bind(null, c?.id ?? null)}
            submitLabel={c ? "Save code" : "Create code"}
          >
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field label="Code" htmlFor="code" help="What customers type. Letters and numbers.">
                <Input
                  id="code"
                  name="code"
                  defaultValue={c?.code ?? ""}
                  className="font-mono uppercase"
                  required
                />
              </Field>
              <Field label="Internal description" htmlFor="description">
                <Input
                  id="description"
                  name="description"
                  defaultValue={c?.description ?? ""}
                  placeholder="Launch week, Grace Church youth"
                />
              </Field>
              <Field label="Type" htmlFor="type">
                <Select id="type" name="type" defaultValue={c?.type ?? "percent"}>
                  <option value="percent">Percentage off</option>
                  <option value="fixed">Amount off (R)</option>
                  <option value="free_shipping">Free delivery</option>
                </Select>
              </Field>
              <Field
                label="Value"
                htmlFor="value"
                help="Percent (1 to 100) or rand amount. Ignored for free delivery."
              >
                <Input
                  id="value"
                  name="value"
                  inputMode="decimal"
                  defaultValue={c ? (c.type === "fixed" ? centsToRands(c.value) : c.value) : ""}
                />
              </Field>
              <Field label="Minimum spend (R)" htmlFor="minSubtotal">
                <Input
                  id="minSubtotal"
                  name="minSubtotal"
                  inputMode="decimal"
                  defaultValue={c?.minSubtotalCents ? centsToRands(c.minSubtotalCents) : ""}
                  placeholder="0"
                />
              </Field>
              <div />
              <Field label="Starts" htmlFor="startsAt">
                <Input id="startsAt" name="startsAt" type="date" defaultValue={day(c?.startsAt ?? null)} />
              </Field>
              <Field label="Ends" htmlFor="endsAt" help="Last day the code works.">
                <Input id="endsAt" name="endsAt" type="date" defaultValue={day(c?.endsAt ?? null)} />
              </Field>
              <Field label="Total uses allowed" htmlFor="usageLimit" help="Blank for no limit.">
                <Input
                  id="usageLimit"
                  name="usageLimit"
                  inputMode="numeric"
                  defaultValue={c?.usageLimit ?? ""}
                />
              </Field>
              <Field
                label="Uses per customer"
                htmlFor="usageLimitPerCustomer"
                help="Counted by email address."
              >
                <Input
                  id="usageLimitPerCustomer"
                  name="usageLimitPerCustomer"
                  inputMode="numeric"
                  defaultValue={c?.usageLimitPerCustomer ?? ""}
                />
              </Field>
            </div>
            <fieldset className="border-t border-line pt-5">
              <legend className="mb-3 text-[13px] font-medium text-ink-soft">
                Applies to (leave all unticked for the whole store)
              </legend>
              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="max-h-56 space-y-1.5 overflow-y-auto">
                  <p className="text-[12px] text-muted">Collections</p>
                  {collections.map((x) => (
                    <label key={x.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="collection"
                        value={x.id}
                        defaultChecked={c?.collectionIds.includes(x.id)}
                        className="accent-ink"
                      />{" "}
                      {x.title}
                    </label>
                  ))}
                </div>
                <div className="max-h-56 space-y-1.5 overflow-y-auto">
                  <p className="text-[12px] text-muted">Products</p>
                  {products.map((x) => (
                    <label key={x.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="product"
                        value={x.id}
                        defaultChecked={c?.productIds.includes(x.id)}
                        className="accent-ink"
                      />{" "}
                      {x.title}
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>
            <Toggle name="active" defaultChecked={c?.active ?? true} label="Code is on" />
          </ActionForm>
        </div>
      </Card>
    </>
  );
}
