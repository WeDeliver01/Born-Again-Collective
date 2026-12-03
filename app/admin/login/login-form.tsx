"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Button } from "@/ui/button";
import { Field, Input } from "@/ui/form";

type Step = "password" | "code";

export function LoginForm({ initialStep, notStaff }: { initialStep: Step; notStaff: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialStep);
  const [error, setError] = useState<string | null>(
    notStaff ? "This account does not have admin access. Sign in with an admin account." : null,
  );
  const [busy, setBusy] = useState(false);
  const [factorId, setFactorId] = useState<string | null>(null);

  async function afterPassword() {
    const supabase = supabaseBrowser();
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (data?.nextLevel === "aal2" && data.currentLevel !== "aal2") {
      const factors = await supabase.auth.mfa.listFactors();
      const totp = factors.data?.totp[0];
      if (totp) {
        setFactorId(totp.id);
        setStep("code");
        return;
      }
    }
    router.replace("/admin");
    router.refresh();
  }

  async function onPassword(form: FormData) {
    setBusy(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.signInWithPassword({
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    if (error) {
      setError("That email and password do not match.");
      setBusy(false);
      return;
    }
    await afterPassword();
    setBusy(false);
  }

  async function onCode(form: FormData) {
    let id = factorId;
    if (!id) {
      const factors = await supabaseBrowser().auth.mfa.listFactors();
      id = factors.data?.totp[0]?.id ?? null;
      if (!id) return;
      setFactorId(id);
    }
    setBusy(true);
    setError(null);
    const { error } = await supabaseBrowser().auth.mfa.challengeAndVerify({
      factorId: id,
      code: String(form.get("code")).replace(/\s/g, ""),
    });
    setBusy(false);
    if (error) {
      setError("That code is not right. Codes change every 30 seconds.");
      return;
    }
    router.replace("/admin");
    router.refresh();
  }

  if (step === "code") {
    return (
      <form action={onCode} className="mt-8 space-y-5">
        <Field label="Authenticator code" htmlFor="code" error={error ?? undefined}>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            pattern="[0-9 ]{6,7}"
          />
        </Field>
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? "Checking" : "Verify"}
        </Button>
      </form>
    );
  }

  return (
    <form action={onPassword} className="mt-8 space-y-5">
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Field label="Password" htmlFor="password" error={error ?? undefined}>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Button type="submit" className="w-full" size="lg" disabled={busy}>
        {busy ? "Signing in" : "Sign in"}
      </Button>
    </form>
  );
}
