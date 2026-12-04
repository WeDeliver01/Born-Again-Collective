import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { DesignTabs } from "@/admin/design-tabs";
import { getDb } from "@/db/client";
import { groupFaqs, listFaqs } from "@/server/content/site";
import { buttonClass } from "@/ui/button";
import { Field, Input, Textarea } from "@/ui/form";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { deleteFaqAction, moveFaqAction, saveFaqAction } from "../actions";

export const metadata: Metadata = { title: "FAQs" };

type Faq = Awaited<ReturnType<typeof listFaqs>>[number];

function Fields({ f, groups }: { f?: Faq; groups: string[] }) {
  const p = f?.id ?? "new";
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[220px_1fr]">
      <Field label="Group" htmlFor={`${p}-group`}>
        <Input
          id={`${p}-group`}
          name="group"
          defaultValue={f?.group ?? groups[0] ?? "General"}
          list="faq-groups"
          maxLength={60}
          required
        />
      </Field>
      <Field label="Question" htmlFor={`${p}-question`}>
        <Input id={`${p}-question`} name="question" defaultValue={f?.question} maxLength={200} required />
      </Field>
      <Field
        label="Answer"
        htmlFor={`${p}-answer`}
        className="sm:col-span-2"
        help="**bold**, - lists and [links](/pages/returns) work here."
      >
        <Textarea
          id={`${p}-answer`}
          name="answer"
          defaultValue={f?.answer}
          rows={4}
          maxLength={4000}
          required
        />
      </Field>
      <label className="flex items-center gap-2 text-[15px]">
        <input
          type="checkbox"
          name="published"
          defaultChecked={f?.published ?? true}
          className="size-4 accent-ink"
        />{" "}
        Show on the site
      </label>
    </div>
  );
}

export default async function FaqsPage() {
  const faqs = await listFaqs(getDb());
  const groups = groupFaqs(faqs);
  const names = groups.map((g) => g.group);
  return (
    <>
      <PageHeader
        title="Design"
        description="Questions customers ask before they buy. They appear on the Questions page and in any FAQ section."
        action={
          <Link href="/faq" target="_blank" className={buttonClass("secondary")}>
            View Questions page
          </Link>
        }
      />
      <DesignTabs active="FAQs" />
      <datalist id="faq-groups">
        {[
          ...new Set([...names, "Orders", "Delivery", "Sizing", "Baptism shirts", "Gift boxes", "Returns"]),
        ].map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      <div className="space-y-6">
        {groups.length ? (
          groups.map((g) => (
            <Card key={g.group}>
              <CardHeader
                title={g.group}
                description={`${g.items.length} ${g.items.length === 1 ? "question" : "questions"}`}
              />
              <ul className="divide-y divide-line">
                {g.items.map((f, i) => (
                  <li key={f.id}>
                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-center gap-3 px-6 py-4 hover:bg-mist/60">
                        <span className="flex-1 font-medium">{f.question}</span>
                        {f.published ? null : <Badge>Hidden</Badge>}
                        <span className="text-[13px] text-gold-deep group-open:hidden">Edit</span>
                      </summary>
                      <div className="space-y-4 px-6 pb-5">
                        <ActionForm key={f.updatedAt.toISOString()} action={saveFaqAction.bind(null, f.id)}>
                          <Fields f={f} groups={names} />
                        </ActionForm>
                        <div className="flex flex-wrap gap-3 border-t border-line pt-4">
                          {i > 0 ? (
                            <ActionForm
                              action={moveFaqAction.bind(null, f.id, -1)}
                              submitLabel="Move up"
                              variant="secondary"
                            />
                          ) : null}
                          {i < g.items.length - 1 ? (
                            <ActionForm
                              action={moveFaqAction.bind(null, f.id, 1)}
                              submitLabel="Move down"
                              variant="secondary"
                            />
                          ) : null}
                          <ActionForm
                            action={deleteFaqAction.bind(null, f.id)}
                            submitLabel="Delete"
                            variant="danger"
                            confirm="Delete this question?"
                          />
                        </div>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </Card>
          ))
        ) : (
          <Card>
            <EmptyState title="No questions yet">
              Add the questions customers ask most: delivery times, sizing, personalisation, returns.
            </EmptyState>
          </Card>
        )}
        <Card>
          <CardHeader title="New question" />
          <ActionForm
            key={faqs.length}
            action={saveFaqAction.bind(null, null)}
            submitLabel="Add question"
            className="px-6 py-5"
          >
            <Fields groups={names} />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
