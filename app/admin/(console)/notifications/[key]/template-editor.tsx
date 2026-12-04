"use client";

import { useEffect, useMemo, useState } from "react";
import { ActionForm } from "@/admin/action-form";
import { renderTemplate } from "@/server/notifications/templates";
import { Button } from "@/ui/button";
import { Field, Input, Textarea } from "@/ui/form";
import { Card, CardHeader } from "@/ui/surface";
import { saveTemplateAction } from "../actions";

export function TemplateEditor({
  templateKey,
  subject: initialSubject,
  body: initialBody,
  enabled,
  variables,
  defaults,
  sample,
}: {
  templateKey: string;
  subject: string;
  body: string;
  enabled: boolean;
  variables: string[];
  defaults: { subject: string; body: string };
  sample: {
    vars: Record<string, string>;
    textBlocks: Record<string, string>;
    store: { name: string; supportEmail: string };
  };
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState(initialBody);
  const [view, setView] = useState<"html" | "text">("html");
  // Follow the saved wording when it changes on the server (a reset), without losing the save message.
  useEffect(() => {
    setSubject(initialSubject);
    setBody(initialBody);
  }, [initialSubject, initialBody]);
  const allowed = useMemo(() => new Set(variables), [variables]);
  const unknown = useMemo(
    () => [
      ...new Set(
        [...`${subject}\n${body}`.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
          .map((m) => m[1]!)
          .filter((v) => !allowed.has(v)),
      ),
    ],
    [subject, body, allowed],
  );
  const preview = useMemo(
    () =>
      renderTemplate(
        { subject, body },
        { storeName: sample.store.name, supportEmail: sample.store.supportEmail, ...sample.vars },
        sample.store,
        sample.textBlocks,
      ),
    [subject, body, sample],
  );
  const changedFromDefault = subject !== defaults.subject || body !== defaults.body;

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader
          title="Wording"
          description="Plain text. A blank line starts a new paragraph. Links become clickable."
        />
        <ActionForm action={saveTemplateAction.bind(null, templateKey)} className="px-6 py-5">
          <Field label="Subject" htmlFor="subject">
            <Input
              id="subject"
              name="subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={200}
            />
          </Field>
          <Field label="Message" htmlFor="body">
            <Textarea
              id="body"
              name="body"
              rows={16}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="font-mono text-[13px] leading-relaxed"
            />
          </Field>
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink-soft">Details you can insert</p>
            <div className="flex flex-wrap gap-1.5">
              {variables.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setBody((b) => `${b}${b.endsWith("\n") || !b ? "" : " "}{{${v}}}`)}
                  className="rounded-full border border-line px-2.5 py-1 font-mono text-[12px] hover:border-ink"
                >
                  {`{{${v}}}`}
                </button>
              ))}
            </div>
            {unknown.length ? (
              <p className="mt-2 text-[13px] text-danger" role="alert">
                This email cannot fill {unknown.map((u) => `{{${u}}}`).join(", ")}. Remove it or pick from the
                list.
              </p>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-[15px]">
            <input type="checkbox" name="enabled" defaultChecked={enabled} className="size-4 accent-ink" />
            Send this email
          </label>
          {changedFromDefault ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setSubject(defaults.subject);
                setBody(defaults.body);
              }}
            >
              Load default wording
            </Button>
          ) : null}
        </ActionForm>
      </Card>
      <Card>
        <CardHeader
          title="Preview"
          description="Filled with example details."
          action={
            <div className="flex rounded-full border border-line p-0.5 text-[13px]">
              {(["html", "text"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  aria-pressed={view === v}
                  className={`rounded-full px-3 py-1 ${view === v ? "bg-ink text-paper" : ""}`}
                >
                  {v === "html" ? "Email" : "Plain text"}
                </button>
              ))}
            </div>
          }
        />
        <div className="px-6 py-5">
          <p className="mb-3 text-[13px] text-muted">
            Subject: <span className="text-ink">{preview.subject}</span>
          </p>
          {view === "html" ? (
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={preview.html}
              className="h-[640px] w-full rounded-[var(--radius-md)] border border-line"
            />
          ) : (
            <pre className="h-[640px] overflow-auto rounded-[var(--radius-md)] border border-line bg-mist p-4 text-[13px] whitespace-pre-wrap">
              {preview.text}
            </pre>
          )}
        </div>
      </Card>
    </div>
  );
}
