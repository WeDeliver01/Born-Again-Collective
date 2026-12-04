"use client";

import { ChevronDown } from "lucide-react";
import { useState, useTransition } from "react";
import { ReauthDialog } from "@/admin/reauth-dialog";
import type { IntegrationDefinition } from "@/server/integrations/registry";
import { Button } from "@/ui/button";
import { Field, Input, Toggle } from "@/ui/form";
import { Badge, Card } from "@/ui/surface";
import { registerYocoWebhookAction, saveIntegrationAction } from "./actions";

interface ViewProps {
  key: string;
  enabled: boolean;
  mode: "live" | "sandbox";
  publicConfig: Record<string, string>;
  secretHints: Record<string, string>;
  configured: boolean;
  missing: string[];
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  updatedAt: string | null;
}

export function IntegrationCard({
  def,
  view,
  webhookUrl,
}: {
  def: IntegrationDefinition;
  view: ViewProps;
  /** Where this provider should send notifications, shown so the admin can paste it if needed. */
  webhookUrl?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [reauth, setReauth] = useState<{ kind: "save"; form: FormData } | { kind: "register" } | null>(null);

  function registerWebhook() {
    setMessage(null);
    startTransition(async () => {
      const result = await registerYocoWebhookAction();
      if (result.status === "reauth") setReauth({ kind: "register" });
      else setMessage({ tone: result.status === "saved" ? "ok" : "error", text: result.message });
    });
  }

  function submit(form: FormData) {
    setMessage(null);
    setFieldErrors({});
    startTransition(async () => {
      const result = await saveIntegrationAction(def.key, form);
      if (result.status === "reauth") setReauth({ kind: "save", form });
      else if (result.status === "saved") {
        setMessage({ tone: "ok", text: result.message });
        for (const f of def.fields.filter((x) => x.secret)) {
          const el = document.getElementById(`${def.key}-${f.name}`) as HTMLInputElement | null;
          if (el) el.value = "";
        }
      } else {
        setMessage({ tone: "error", text: result.message });
        setFieldErrors(result.fieldErrors ?? {});
      }
    });
  }

  const status = view.enabled ? (
    <Badge tone="success">On{def.hasModes ? ` · ${view.mode}` : ""}</Badge>
  ) : view.configured ? (
    <Badge>Off</Badge>
  ) : (
    <Badge tone="warning">Not set up</Badge>
  );

  return (
    <Card>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-4 px-6 py-5 text-left"
      >
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <h3 className="text-[16px] font-semibold tracking-[-0.01em]">{def.name}</h3>
            {status}
          </div>
          <p className="mt-0.5 text-sm text-muted">{def.purpose}</p>
          {view.lastError ? (
            <p className="mt-1 text-[13px] text-danger">Last error: {view.lastError}</p>
          ) : null}
        </div>
        <ChevronDown size={18} className={open ? "rotate-180 transition" : "transition"} aria-hidden />
      </button>
      {open ? (
        <form action={submit} className="space-y-5 border-t border-line px-6 py-6">
          <Toggle name="enabled" defaultChecked={view.enabled} label={`Use ${def.name}`} />
          {def.hasModes ? (
            <fieldset className="flex gap-6 text-[15px]">
              <legend className="mb-2 text-[13px] font-medium text-ink-soft">Environment</legend>
              {(["live", "sandbox"] as const).map((m) => (
                <label key={m} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="mode"
                    value={m}
                    defaultChecked={view.mode === m}
                    className="accent-ink"
                  />
                  {m === "live" ? "Live" : "Sandbox"}
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            {def.fields.map((f) => {
              const id = `${def.key}-${f.name}`;
              const saved = view.secretHints[f.name];
              return (
                <Field
                  key={f.name}
                  label={f.label + (f.required ? "" : " (optional)")}
                  htmlFor={id}
                  error={fieldErrors[f.name]}
                  help={
                    f.secret && saved ? (
                      <span className="flex items-center justify-between gap-3">
                        <span>Saved: {saved}. Leave blank to keep it.</span>
                        <label className="flex items-center gap-1.5 whitespace-nowrap">
                          <input type="checkbox" name={`clear:${f.name}`} className="accent-danger" /> Remove
                        </label>
                      </span>
                    ) : (
                      f.help
                    )
                  }
                >
                  <Input
                    id={id}
                    name={f.name}
                    type={f.secret ? "password" : f.type === "number" ? "text" : (f.type ?? "text")}
                    inputMode={f.type === "number" ? "numeric" : undefined}
                    autoComplete={f.secret ? "new-password" : "off"}
                    placeholder={f.secret && saved ? saved : f.placeholder}
                    defaultValue={f.secret ? "" : (view.publicConfig[f.name] ?? "")}
                    aria-invalid={fieldErrors[f.name] ? true : undefined}
                  />
                </Field>
              );
            })}
          </div>
          <div className="flex items-center gap-4 pt-1">
            <Button type="submit" disabled={pending}>
              {pending ? "Saving" : "Save"}
            </Button>
            {message ? (
              <p
                role="status"
                className={message.tone === "ok" ? "text-sm text-success" : "text-sm text-danger"}
              >
                {message.text}
              </p>
            ) : null}
          </div>
          {webhookUrl ? (
            <div className="space-y-3 rounded-[var(--radius-md)] bg-mist px-4 py-4 text-sm">
              <p>
                Notification URL: <code className="font-mono text-[13px] break-all">{webhookUrl}</code>
              </p>
              {def.key === "yoco" ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" variant="secondary" disabled={pending} onClick={registerWebhook}>
                    Register with Yoco
                  </Button>
                  <span className="text-[13px] text-muted">
                    Saves the secret key first, then this registers the URL and stores the signing secret Yoco
                    returns. Press it again whenever the store's web address changes; the old registration is
                    removed.
                  </span>
                </div>
              ) : def.key === "whatsapp" ? (
                <p className="text-[13px] text-muted">
                  In the Meta app, open WhatsApp &gt; Configuration, paste this as the callback URL with your
                  verify token, and subscribe to the messages field. Customers who reply STOP are then opted
                  out.
                </p>
              ) : (
                <p className="text-[13px] text-muted">
                  Sent with every payment, so there is nothing to register. Notifications are accepted only
                  from BobPay's own servers and are confirmed with BobPay before an order is marked paid.
                </p>
              )}
            </div>
          ) : null}
        </form>
      ) : null}
      <ReauthDialog
        open={reauth !== null}
        onCancel={() => setReauth(null)}
        onConfirmed={() => {
          const next = reauth;
          setReauth(null);
          if (next?.kind === "save") submit(next.form);
          if (next?.kind === "register") registerWebhook();
        }}
      />
    </Card>
  );
}
