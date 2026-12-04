"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useActionState, useEffect } from "react";
import { Button } from "@/ui/button";
import { cn } from "@/ui/cn";
import { SubmissionKey, useSubmissionKey } from "@/ui/submission-key";
import type { ActionState } from "./action";

/**
 * A form bound to a server action that returns ActionState. Shows the result next to the submit
 * button and follows `redirect` when the action asks for it.
 */
export function ActionForm({
  action,
  children,
  submitLabel = "Save",
  className,
  footer,
  confirm,
  variant = "primary",
  hideSubmit,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  children?: ReactNode;
  submitLabel?: string;
  className?: string;
  footer?: ReactNode;
  confirm?: string;
  variant?: "primary" | "secondary" | "danger" | "gold";
  hideSubmit?: boolean;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(action, { ok: false, message: "" });
  const submissionKey = useSubmissionKey(state);
  useEffect(() => {
    if (state.redirect) router.push(state.redirect);
  }, [state, router]);
  return (
    <form
      action={formAction}
      className={cn("space-y-5", className)}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      <SubmissionKey value={submissionKey} />
      <FieldErrorsContext errors={state.fieldErrors} />
      {children}
      {hideSubmit ? null : (
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" disabled={pending} variant={variant}>
            {pending ? "Working" : submitLabel}
          </Button>
          {footer}
          {state.message ? (
            <p role="status" className={state.ok ? "text-sm text-success" : "text-sm text-danger"}>
              {state.message}
              {state.fieldErrors && Object.keys(state.fieldErrors).length ? (
                <span className="block text-[13px]">
                  {Object.entries(state.fieldErrors)
                    .slice(0, 4)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" · ")}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
      )}
    </form>
  );
}

function FieldErrorsContext({ errors }: { errors?: Record<string, string> }) {
  useEffect(() => {
    document.querySelectorAll("[aria-invalid='true'][data-af]").forEach((el) => {
      el.removeAttribute("aria-invalid");
    });
    for (const name of Object.keys(errors ?? {})) {
      const el = document.querySelector(`[name="${CSS.escape(name)}"]`);
      if (el) {
        el.setAttribute("aria-invalid", "true");
        el.setAttribute("data-af", "1");
      }
    }
  }, [errors]);
  return null;
}
