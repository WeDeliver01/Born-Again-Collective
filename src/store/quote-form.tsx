"use client";

import { Plus, X } from "lucide-react";
import { useActionState, useState } from "react";
import { cn } from "@/ui/cn";
import { idleStore } from "./action-state";
import { requestQuoteAction } from "./quote-actions";

const inputCls =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger";

function Field({
  label,
  name,
  error,
  className,
  ...rest
}: {
  label: string;
  name: string;
  error?: string;
  className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[13px] text-ink-soft">{label}</span>
      <input name={name} aria-invalid={error ? true : undefined} className={inputCls} {...rest} />
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : null}
    </label>
  );
}

export function QuoteForm() {
  const [state, action, pending] = useActionState(requestQuoteAction, idleStore);
  const [rows, setRows] = useState([0]);
  const [next, setNext] = useState(1);
  const e = state.fieldErrors ?? {};

  if (state.ok) {
    return (
      <div className="rounded-[var(--radius-lg)] bg-mist px-8 py-12" role="status">
        <p className="font-display text-3xl">Thank you</p>
        <p className="mt-3 text-[15px] text-ink-soft">
          Your request{" "}
          {state.message.startsWith("QR-") ? <span className="text-ink">{state.message}</span> : null} is in.
          We have emailed you a copy and will send your quote soon.
        </p>
      </div>
    );
  }

  return (
    <form
      action={action}
      className="space-y-5 rounded-[var(--radius-lg)] border border-line p-6 sm:p-8"
      noValidate
    >
      <input type="hidden" name="rows" value={next} />
      <div aria-hidden="true" className="absolute -left-[9999px]">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Your name" name="name" autoComplete="name" error={e.name} />
        <Field label="Church, school or group (optional)" name="organisation" autoComplete="organization" />
        <Field label="Email" name="email" type="email" autoComplete="email" error={e.email} />
        <Field label="Mobile number" name="phone" type="tel" autoComplete="tel" error={e.phone} />
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-2 text-[15px] font-medium">What do you need?</legend>
        {rows.map((r, i) => (
          <div
            key={r}
            className="grid grid-cols-[minmax(0,1fr)_90px_auto] items-start gap-3 sm:grid-cols-[1.4fr_90px_1fr_auto]"
          >
            <Field
              label={i === 0 ? "Item" : ""}
              name={`items.${r}.description`}
              placeholder="Black tee, gold print"
              error={e[`items.${i}.description`]}
              aria-label="Item"
            />
            <Field
              label={i === 0 ? "How many" : ""}
              name={`items.${r}.quantity`}
              inputMode="numeric"
              error={e[`items.${i}.quantity`]}
              aria-label="How many"
            />
            <Field
              label={i === 0 ? "Sizes (optional)" : ""}
              name={`items.${r}.sizes`}
              placeholder="10 S, 20 M, 15 L"
              className="col-span-2 sm:col-span-1"
              aria-label="Sizes"
            />
            <button
              type="button"
              onClick={() => setRows(rows.filter((x) => x !== r))}
              disabled={rows.length === 1}
              className={cn(
                "flex h-12 w-10 items-center justify-center rounded-full text-muted hover:text-ink disabled:invisible",
                i === 0 && "mt-[26px]",
              )}
              aria-label="Remove item"
            >
              <X size={16} />
            </button>
          </div>
        ))}
        {e.items ? <p className="text-[12px] text-danger">{e.items}</p> : null}
        {rows.length < 20 ? (
          <button
            type="button"
            onClick={() => {
              setRows([...rows, next]);
              setNext(next + 1);
            }}
            className="inline-flex items-center gap-2 text-[14px] text-ink-soft underline hover:text-ink"
          >
            <Plus size={15} /> Add another item
          </button>
        ) : null}
      </fieldset>
      <Field
        label="Needed by (optional)"
        name="neededBy"
        type="date"
        error={e.neededBy}
        className="sm:w-1/2"
      />
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Anything else (optional)</span>
        <textarea
          name="details"
          rows={4}
          maxLength={4000}
          placeholder="Wording, colours, delivery address or questions"
          className="w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 py-3 text-[15px] focus:border-ink focus:outline-none"
        />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="h-12 rounded-full bg-ink px-8 text-[15px] font-medium text-paper transition hover:bg-ink-soft disabled:opacity-40"
        >
          {pending ? "Sending" : "Ask for a quote"}
        </button>
        {!state.ok && state.message ? (
          <p role="alert" className="text-[14px] text-danger">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
