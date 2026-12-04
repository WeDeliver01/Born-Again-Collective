"use client";

import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Button } from "@/ui/button";
import { completeSignInAction } from "../account-actions";

const inputCls =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none";

export function SignInForm({ next, google, error }: { next: string; google: boolean; error?: string }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | undefined>(error);
  const [busy, setBusy] = useState(false);

  const callback = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function sendLink(form: FormData) {
    const value = String(form.get("email") ?? "")
      .trim()
      .toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      setMessage("Enter a valid email address.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    const { error } = await supabaseBrowser().auth.signInWithOtp({
      email: value,
      options: { emailRedirectTo: callback(), shouldCreateUser: true },
    });
    setBusy(false);
    if (error) {
      setMessage(
        error.status === 429
          ? "Too many requests. Please wait a minute and try again."
          : "We could not send the email. Please try again.",
      );
      return;
    }
    setEmail(value);
    setStep("code");
  }

  async function verify(form: FormData) {
    const token = String(form.get("code") ?? "").replace(/\s/g, "");
    if (!/^\d{6,10}$/.test(token)) {
      setMessage("Enter the code from the email.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    const { error } = await supabaseBrowser().auth.verifyOtp({ email, token, type: "email" });
    if (error) {
      setBusy(false);
      setMessage("That code is not right or has expired.");
      return;
    }
    const r = await completeSignInAction(next);
    if (r.ok && r.redirect) {
      window.location.assign(r.redirect);
      return;
    }
    setBusy(false);
    setMessage(r.message);
  }

  async function withGoogle() {
    setBusy(true);
    const { error } = await supabaseBrowser().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback() },
    });
    if (error) {
      setBusy(false);
      setMessage("Google sign-in is not available right now. Use your email instead.");
    }
  }

  return (
    <div className="mt-10 space-y-6">
      {step === "email" ? (
        <form action={sendLink} className="space-y-4" noValidate>
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-ink-soft">Email</span>
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              defaultValue={email}
              className={inputCls}
            />
          </label>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? "Sending" : "Email me a sign-in link"}
          </Button>
        </form>
      ) : (
        <form action={verify} className="space-y-4" noValidate>
          <p className="text-[15px] text-ink-soft">
            We sent a sign-in link to <span className="text-ink">{email}</span>. Open it on this device, or
            enter the code from the email.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-ink-soft">Code</span>
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              className={`${inputCls} tracking-[0.3em]`}
            />
          </label>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? "Checking" : "Sign in"}
          </Button>
          <button
            type="button"
            className="text-[14px] text-ink-soft underline"
            onClick={() => {
              setStep("email");
              setMessage(undefined);
            }}
          >
            Use a different email
          </button>
        </form>
      )}
      {message ? (
        <p role="alert" className="text-[14px] text-danger">
          {message}
        </p>
      ) : null}
      {google && step === "email" ? (
        <>
          <div className="flex items-center gap-4 text-[13px] text-muted">
            <span className="h-px flex-1 bg-line" />
            or
            <span className="h-px flex-1 bg-line" />
          </div>
          <Button variant="secondary" size="lg" className="w-full" disabled={busy} onClick={withGoogle}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z"
              />
              <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.6V6.7h-4a12 12 0 0 0 0 10.8l4-3.1z" />
              <path
                fill="#EA4335"
                d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.7l4 3.1C6.3 6.9 8.9 4.8 12 4.8z"
              />
            </svg>
            Continue with Google
          </Button>
        </>
      ) : null}
    </div>
  );
}
