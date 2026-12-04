"use client";

import { createContext, type ReactNode, useActionState, useContext, useEffect } from "react";
import { cn } from "@/ui/cn";
import { idleStore, type StoreState } from "../action-state";

/** A storefront form bound to a server action: shows the result and follows a redirect. */
const FieldErrors = createContext<Record<string, string>>({});

export function StoreForm({
  action,
  children,
  submitLabel,
  variant = "primary",
  className,
  confirm,
}: {
  action: (prev: StoreState, form: FormData) => Promise<StoreState>;
  children?: ReactNode;
  submitLabel: string;
  variant?: "primary" | "secondary" | "danger" | "link";
  className?: string;
  confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, idleStore);
  useEffect(() => {
    if (state.redirect) window.location.assign(state.redirect);
  }, [state]);
  const errors = state.fieldErrors ?? {};
  return (
    <form
      action={formAction}
      className={cn("space-y-4", className)}
      noValidate
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      <FieldErrors.Provider value={errors}>{children}</FieldErrors.Provider>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className={cn(
            "disabled:opacity-40",
            variant === "link"
              ? "text-[14px] text-ink-soft underline hover:text-ink"
              : "h-11 rounded-full px-6 text-[14px] font-medium transition",
            variant === "primary" && "bg-ink text-paper hover:bg-ink-soft",
            variant === "secondary" && "border border-line hover:border-ink",
            variant === "danger" && "border border-danger/30 text-danger hover:bg-danger/5",
          )}
        >
          {pending ? "Working" : submitLabel}
        </button>
        {state.message ? (
          <p role="status" className={cn("text-[14px]", state.ok ? "text-success" : "text-danger")}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}

const inputCls =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger";

export function StoreField({
  label,
  name,
  className,
  ...rest
}: {
  label: string;
  name: string;
  className?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const error = useContext(FieldErrors)[name];
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-[13px] text-ink-soft">{label}</span>
      <input name={name} aria-invalid={error ? true : undefined} className={inputCls} {...rest} />
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : null}
    </label>
  );
}

export function StoreSelect({
  label,
  name,
  options,
  defaultValue,
}: {
  label: string;
  name: string;
  options: readonly string[];
  defaultValue?: string;
}) {
  const error = useContext(FieldErrors)[name];
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-ink-soft">{label}</span>
      <select
        name={name}
        defaultValue={defaultValue ?? ""}
        aria-invalid={error ? true : undefined}
        className={inputCls}
      >
        <option value="" disabled>
          Choose
        </option>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
      {error ? <span className="mt-1 block text-[12px] text-danger">{error}</span> : null}
    </label>
  );
}
