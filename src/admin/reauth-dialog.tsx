"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Button } from "@/ui/button";
import { Field, Input } from "@/ui/form";

/**
 * Asks the admin to prove it is still them before a sensitive change: password, then the
 * authenticator code if 2FA is enrolled. On success the session carries a fresh sign-in time and
 * the caller retries its action.
 */
export function ReauthDialog({
  open,
  onCancel,
  onConfirmed,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirmed: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"password" | "code">("password");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [factorId, setFactorId] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setStep("password");
      setError(null);
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  async function onPassword(form: FormData) {
    setBusy(true);
    setError(null);
    const supabase = supabaseBrowser();
    const { data: user } = await supabase.auth.getUser();
    const email = user.user?.email;
    if (!email) {
      setBusy(false);
      setError("Your session has ended. Sign in again.");
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password: String(form.get("password")),
    });
    if (error) {
      setBusy(false);
      setError("That password is not right.");
      return;
    }
    const factors = await supabase.auth.mfa.listFactors();
    const totp = factors.data?.totp.find((f) => f.status === "verified");
    setBusy(false);
    if (totp) {
      setFactorId(totp.id);
      setStep("code");
      return;
    }
    onConfirmed();
  }

  async function onCode(form: FormData) {
    if (!factorId) return;
    setBusy(true);
    const { error } = await supabaseBrowser().auth.mfa.challengeAndVerify({
      factorId,
      code: String(form.get("code")).replace(/\s/g, ""),
    });
    setBusy(false);
    if (error) {
      setError("That code is not right.");
      return;
    }
    onConfirmed();
  }

  return (
    <dialog
      ref={ref}
      onCancel={onCancel}
      className="m-auto w-full max-w-sm rounded-[var(--radius-xl)] p-0 shadow-[var(--shadow-soft)] backdrop:bg-ink/30 backdrop:backdrop-blur-sm"
    >
      <form action={step === "password" ? onPassword : onCode} className="space-y-5 p-7">
        <div>
          <h2 className="text-[18px] font-semibold tracking-[-0.01em]">Confirm it is you</h2>
          <p className="mt-1 text-sm text-muted">
            {step === "password"
              ? "Enter your password to change credentials."
              : "Enter the code from your authenticator app."}
          </p>
        </div>
        {step === "password" ? (
          <Field label="Password" htmlFor="reauth-password" error={error ?? undefined}>
            <Input
              id="reauth-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
            />
          </Field>
        ) : (
          <Field label="Code" htmlFor="reauth-code" error={error ?? undefined}>
            <Input
              id="reauth-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              autoFocus
            />
          </Field>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Checking" : "Confirm"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
