import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { CSV_COLUMNS } from "@/server/catalog/csv";
import { Field } from "@/ui/form";
import { Card, CardHeader, PageHeader } from "@/ui/surface";
import { importCsvAction } from "../actions";

export const metadata: Metadata = { title: "Import products" };

export default function ImportPage() {
  return (
    <>
      <PageHeader
        title="Import products"
        description="Add or update many products at once from a spreadsheet saved as CSV."
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-6">
          <ActionForm action={importCsvAction} submitLabel="Import">
            <Field
              label="CSV file"
              htmlFor="file"
              help="Products with a slug that already exists are updated. Stock in the file replaces stock on hand."
            >
              <input
                id="file"
                name="file"
                type="file"
                accept=".csv,text/csv"
                required
                className="block text-sm"
              />
            </Field>
          </ActionForm>
        </Card>
        <Card>
          <CardHeader
            title="Format"
            description="One row per variant. Rows with the same slug are one product."
          />
          <ul className="space-y-1 px-6 py-5 text-[13px] text-ink-soft">
            {CSV_COLUMNS.map((c) => (
              <li key={c}>
                <code>{c}</code>
                {c === "slug" || c === "title" || c === "price" ? (
                  <span className="text-danger"> required</span>
                ) : null}
              </li>
            ))}
            <li className="pt-2 text-muted">
              kind: standard, baptism, gift_box or addon. tags: separated by semicolons. stock_mode: tracked,
              made_to_order or untracked. Prices in rand.
            </li>
            <li className="pt-2">
              Tip:{" "}
              <a href="/admin/products-export" className="text-gold-deep underline">
                export
              </a>{" "}
              first to get a file in the right shape.
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}
