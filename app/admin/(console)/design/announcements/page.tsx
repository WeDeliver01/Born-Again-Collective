import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { DesignTabs } from "@/admin/design-tabs";
import { getDb } from "@/db/client";
import { currentAnnouncement, listAnnouncements } from "@/server/content/site";
import { Field, Input } from "@/ui/form";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { deleteAnnouncementAction, moveAnnouncementAction, saveAnnouncementAction } from "../actions";

export const metadata: Metadata = { title: "Announcements" };

type Row = Awaited<ReturnType<typeof listAnnouncements>>[number];

/** A timestamp as the value of a datetime-local input, in South African time. */
const local = (d: Date | null) => (d ? new Date(d.getTime() + 2 * 3_600_000).toISOString().slice(0, 16) : "");

function Fields({ a }: { a?: Row }) {
  const p = a?.id ?? "new";
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Message" htmlFor={`${p}-text`} className="sm:col-span-2">
        <Input
          id={`${p}-text`}
          name="text"
          defaultValue={a?.text}
          maxLength={160}
          placeholder="Free delivery on orders over R750"
          required
        />
      </Field>
      <Field label="Link text (optional)" htmlFor={`${p}-linkLabel`}>
        <Input
          id={`${p}-linkLabel`}
          name="linkLabel"
          defaultValue={a?.linkLabel}
          maxLength={40}
          placeholder="Shop now"
        />
      </Field>
      <Field label="Link (optional)" htmlFor={`${p}-linkUrl`}>
        <Input
          id={`${p}-linkUrl`}
          name="linkUrl"
          defaultValue={a?.linkUrl}
          maxLength={500}
          placeholder="/shop"
        />
      </Field>
      <Field label="Starts (optional)" htmlFor={`${p}-startsAt`} help="South African time.">
        <Input
          id={`${p}-startsAt`}
          name="startsAt"
          type="datetime-local"
          defaultValue={local(a?.startsAt ?? null)}
        />
      </Field>
      <Field label="Ends (optional)" htmlFor={`${p}-endsAt`}>
        <Input
          id={`${p}-endsAt`}
          name="endsAt"
          type="datetime-local"
          defaultValue={local(a?.endsAt ?? null)}
        />
      </Field>
      <label className="flex items-center gap-2 text-[15px]">
        <input
          type="checkbox"
          name="active"
          defaultChecked={a?.active ?? true}
          className="size-4 accent-ink"
        />{" "}
        On
      </label>
      <label className="flex items-center gap-2 text-[15px]">
        <input
          type="checkbox"
          name="dismissible"
          defaultChecked={a?.dismissible ?? true}
          className="size-4 accent-ink"
        />{" "}
        Customers can close it
      </label>
    </div>
  );
}

export default async function AnnouncementsPage() {
  const db = getDb();
  const [rows, showing] = await Promise.all([listAnnouncements(db), currentAnnouncement(db)]);
  return (
    <>
      <PageHeader
        title="Design"
        description="A short message across the top of every page. Only one shows at a time: the first one that is on and inside its dates."
      />
      <DesignTabs active="Announcements" />
      <div className="space-y-6">
        {rows.length ? (
          rows.map((a, i) => (
            <Card key={a.id}>
              <CardHeader
                title={a.text}
                action={
                  <span className="flex flex-wrap gap-1.5">
                    {showing?.id === a.id ? (
                      <Badge tone="success">Showing now</Badge>
                    ) : a.active ? (
                      <Badge>Scheduled or waiting</Badge>
                    ) : (
                      <Badge>Off</Badge>
                    )}
                  </span>
                }
              />
              <ActionForm
                key={a.updatedAt.toISOString()}
                action={saveAnnouncementAction.bind(null, a.id)}
                className="px-6 py-5"
              >
                <Fields a={a} />
              </ActionForm>
              <div className="flex flex-wrap gap-3 border-t border-line px-6 py-4">
                {i > 0 ? (
                  <ActionForm
                    action={moveAnnouncementAction.bind(null, a.id, -1)}
                    submitLabel="Move up"
                    variant="secondary"
                  />
                ) : null}
                {i < rows.length - 1 ? (
                  <ActionForm
                    action={moveAnnouncementAction.bind(null, a.id, 1)}
                    submitLabel="Move down"
                    variant="secondary"
                  />
                ) : null}
                <ActionForm
                  action={deleteAnnouncementAction.bind(null, a.id)}
                  submitLabel="Delete"
                  variant="danger"
                  confirm="Delete this announcement?"
                />
              </div>
            </Card>
          ))
        ) : (
          <Card>
            <EmptyState title="No announcements">
              Add one below to show it across the top of the store.
            </EmptyState>
          </Card>
        )}
        <Card>
          <CardHeader title="New announcement" />
          <ActionForm
            key={rows.length}
            action={saveAnnouncementAction.bind(null, null)}
            submitLabel="Add announcement"
            className="px-6 py-5"
          >
            <Fields />
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
