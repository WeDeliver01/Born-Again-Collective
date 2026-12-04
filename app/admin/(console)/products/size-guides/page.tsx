import { asc } from "drizzle-orm";
import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { getDb, schema } from "@/db/client";
import { Field, Input, Textarea } from "@/ui/form";
import { Card, CardHeader, PageHeader } from "@/ui/surface";
import { deleteSizeGuideAction, saveSizeGuideAction } from "./actions";

export const metadata: Metadata = { title: "Size guides" };

type Guide = typeof schema.sizeGuides.$inferSelect;

function GuideForm({ guide }: { guide?: Guide }) {
  return (
    <ActionForm
      action={saveSizeGuideAction.bind(null, guide?.id ?? null)}
      submitLabel={guide ? "Save guide" : "Add guide"}
    >
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Field label="Name" htmlFor={`name-${guide?.id ?? "new"}`}>
          <Input
            id={`name-${guide?.id ?? "new"}`}
            name="name"
            defaultValue={guide?.name ?? ""}
            placeholder="Unisex tee"
          />
        </Field>
        <Field label="Column headings" htmlFor={`cols-${guide?.id ?? "new"}`} help="Comma separated">
          <Input
            id={`cols-${guide?.id ?? "new"}`}
            name="columns"
            defaultValue={guide?.columns.join(", ") ?? "Size, Chest (cm), Length (cm)"}
          />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {Array.from({ length: 12 }, (_, i) => (
          <Input
            key={i}
            name={`row${i}`}
            defaultValue={guide?.rows[i]?.join(", ") ?? ""}
            placeholder={i === 0 ? "S, 96, 70" : `Row ${i + 1}`}
            aria-label={`Row ${i + 1}`}
          />
        ))}
      </div>
      <Field label="Notes" htmlFor={`notes-${guide?.id ?? "new"}`}>
        <Textarea
          id={`notes-${guide?.id ?? "new"}`}
          name="notes"
          rows={2}
          defaultValue={guide?.notes ?? ""}
          placeholder="Measured flat, armpit to armpit."
        />
      </Field>
    </ActionForm>
  );
}

export default async function SizeGuides() {
  const guides = await getDb().select().from(schema.sizeGuides).orderBy(asc(schema.sizeGuides.name));
  return (
    <>
      <PageHeader
        title="Size guides"
        description="Attach a guide to a product and customers see it next to the size picker."
      />
      <div className="space-y-6">
        {guides.map((g) => (
          <Card key={g.id}>
            <CardHeader
              title={g.name}
              action={
                <ActionForm
                  action={deleteSizeGuideAction.bind(null, g.id)}
                  submitLabel="Delete"
                  variant="secondary"
                  confirm="Delete this size guide? Products using it will show no guide."
                />
              }
            />
            <div className="px-6 py-6">
              <GuideForm guide={g} />
            </div>
          </Card>
        ))}
        <Card>
          <CardHeader title="New size guide" />
          <div className="px-6 py-6">
            <GuideForm />
          </div>
        </Card>
      </div>
    </>
  );
}
