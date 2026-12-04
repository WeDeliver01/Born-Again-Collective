"use client";

import { useActionState, useEffect, useState } from "react";
import { cn } from "@/ui/cn";
import { SubmissionKey, useSubmissionKey } from "@/ui/submission-key";
import { idleStore } from "./action-state";
import { payQuoteAction } from "./quote-actions";

export function QuotePay({
  number,
  token,
  methods,
  validUntil,
}: {
  number: string;
  token: string;
  methods: { method: string; label: string; detail: string }[];
  validUntil: string | null;
}) {
  const [state, action, pending] = useActionState(payQuoteAction.bind(null, number, token), idleStore);
  const submissionKey = useSubmissionKey(state);
  const [method, setMethod] = useState(methods[0]?.method ?? "");
  useEffect(() => {
    if (state.ok && state.redirect) window.location.assign(state.redirect);
  }, [state]);
  return (
    <form action={action} className="mt-6 space-y-3">
      <SubmissionKey value={submissionKey} />
      <p className="text-[15px] font-medium">How would you like to pay?</p>
      {methods.map((m) => (
        <label
          key={m.method}
          className={cn(
            "flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border px-4 py-3.5",
            method === m.method ? "border-ink" : "border-line",
          )}
        >
          <input
            type="radio"
            name="method"
            value={m.method}
            checked={method === m.method}
            onChange={() => setMethod(m.method)}
            className="mt-1 accent-ink"
          />
          <span>
            <span className="block text-[15px]">{m.label}</span>
            <span className="block text-[13px] text-muted">{m.detail}</span>
          </span>
        </label>
      ))}
      <button
        type="submit"
        disabled={pending || !method}
        className="h-12 rounded-full bg-ink px-8 text-[15px] font-medium text-paper disabled:opacity-40"
      >
        {pending ? "Opening payment" : "Pay now"}
      </button>
      {validUntil ? <p className="text-[13px] text-muted">This quote is valid until {validUntil}.</p> : null}
      {!state.ok && state.message ? <p className="text-[14px] text-danger">{state.message}</p> : null}
    </form>
  );
}
