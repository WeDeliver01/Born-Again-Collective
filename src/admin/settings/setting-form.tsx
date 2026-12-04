"use client";

import { useState, useTransition } from "react";
import { ReauthDialog } from "@/admin/reauth-dialog";
import type { SettingField } from "@/server/settings/fields";
import { Button } from "@/ui/button";
import { Field, Input, Select, Textarea, Toggle } from "@/ui/form";
import { Card, CardHeader } from "@/ui/surface";
import { saveSettingAction } from "./actions";

function read(obj: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined),
      obj,
    );
}

function moneyDefault(v: unknown): string {
  return typeof v === "number" ? (v / 100).toFixed(2) : "";
}

export function SettingForm({
  settingKey,
  label,
  description,
  fields,
  value,
  version,
  updatedAt,
}: {
  settingKey: string;
  label: string;
  description: string;
  fields: SettingField[];
  value: unknown;
  version: number;
  updatedAt: string | null;
}) {
  const [currentVersion, setVersion] = useState(version);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reauth, setReauth] = useState<FormData | null>(null);

  function submit(form: FormData) {
    setMessage(null);
    setErrors({});
    start(async () => {
      const r = await saveSettingAction(settingKey, currentVersion, form);
      if (r.status === "reauth") setReauth(form);
      else if (r.status === "saved") {
        setVersion(r.version);
        setMessage({ ok: true, text: r.message });
      } else {
        setMessage({ ok: false, text: r.message });
        setErrors(r.fieldErrors ?? {});
      }
    });
  }

  return (
    <Card>
      <CardHeader
        title={label}
        description={description}
        action={
          updatedAt ? (
            <span className="text-[12px] whitespace-nowrap text-muted">v{currentVersion}</span>
          ) : null
        }
      />
      <form action={submit} className="space-y-5 px-6 py-6">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {fields.map((f) => {
            const id = `${settingKey}-${f.path}`;
            const v = read(value, f.path);
            const error = errors[f.path];
            const wide = f.type === "boolean" || f.type === "textarea" || f.type === "multiselect";
            if (f.type === "boolean") {
              return (
                <div key={f.path} className="sm:col-span-2">
                  <Toggle name={f.path} defaultChecked={v === true} label={f.label} help={f.help} />
                </div>
              );
            }
            if (f.type === "multiselect") {
              const selected = Array.isArray(v) ? (v as string[]) : [];
              return (
                <fieldset key={f.path} className="sm:col-span-2">
                  <legend className="mb-2 text-[13px] font-medium text-ink-soft">{f.label}</legend>
                  <div className="flex flex-wrap gap-5">
                    {f.options.map((o) => (
                      <label key={o.value} className="flex items-center gap-2 text-[15px]">
                        <input
                          type="checkbox"
                          name={f.path}
                          value={o.value}
                          defaultChecked={selected.includes(o.value)}
                          className="accent-ink"
                        />
                        {o.label}
                      </label>
                    ))}
                  </div>
                  {error ? <p className="mt-1 text-[13px] text-danger">{error}</p> : null}
                </fieldset>
              );
            }
            const suffix = "suffix" in f ? f.suffix : undefined;
            return (
              <Field
                key={f.path}
                label={f.label}
                htmlFor={id}
                help={f.help}
                error={error}
                className={wide ? "sm:col-span-2" : undefined}
              >
                {f.type === "textarea" ? (
                  <Textarea id={id} name={f.path} defaultValue={String(v ?? "")} />
                ) : f.type === "select" ? (
                  <Select id={id} name={f.path} defaultValue={String(v ?? "")}>
                    {f.allowEmpty ? <option value="">Choose</option> : null}
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {f.optionLabels?.[o] ?? o}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <div className="relative">
                    {f.type === "money" ? (
                      <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[15px] text-muted">
                        R
                      </span>
                    ) : null}
                    <Input
                      id={id}
                      name={f.path}
                      inputMode={
                        f.type === "money" || f.type === "number"
                          ? "decimal"
                          : f.type === "integer"
                            ? "numeric"
                            : undefined
                      }
                      type={f.type === "email" || f.type === "tel" ? f.type : "text"}
                      maxLength={"maxLength" in f ? f.maxLength : undefined}
                      defaultValue={
                        f.type === "money"
                          ? moneyDefault(v)
                          : f.type === "integerList" && Array.isArray(v)
                            ? v.join(", ")
                            : String(v ?? "")
                      }
                      className={f.type === "money" ? "pl-8" : suffix ? "pr-24" : undefined}
                      aria-invalid={error ? true : undefined}
                    />
                    {suffix ? (
                      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[13px] text-muted">
                        {suffix}
                      </span>
                    ) : null}
                  </div>
                )}
              </Field>
            );
          })}
        </div>
        <div className="flex items-center gap-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving" : "Save"}
          </Button>
          {message ? (
            <p role="status" className={message.ok ? "text-sm text-success" : "text-sm text-danger"}>
              {message.text}
            </p>
          ) : null}
        </div>
      </form>
      <ReauthDialog
        open={reauth !== null}
        onCancel={() => setReauth(null)}
        onConfirmed={() => {
          const f = reauth;
          setReauth(null);
          if (f) submit(f);
        }}
      />
    </Card>
  );
}
