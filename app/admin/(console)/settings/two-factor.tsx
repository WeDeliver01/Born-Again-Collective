"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Button } from "@/ui/button";
import { Field, Input } from "@/ui/form";
import { Badge } from "@/ui/surface";

export function TwoFactor({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [enroll, setEnroll] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setError(null);
    const supabase = supabaseBrowser();
    // Remove any half-finished enrolment so a fresh QR code can be issued.
    const existing = await supabase.auth.mfa.listFactors();
    for (const f of existing.data?.all ?? []) {
      if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: `Admin ${Date.now()}`,
    });
    setBusy(false);
    if (error || !data) {
      setError(error?.message ?? "Could not start set-up.");
      return;
    }
    setEnroll({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function verify(form: FormData) {
    if (!enroll) return;
    setBusy(true);
    const { error } = await supabaseBrowser().auth.mfa.challengeAndVerify({
      factorId: enroll.factorId,
      code: String(form.get("code")).replace(/\s/g, ""),
    });
    setBusy(false);
    if (error) {
      setError("That code is not right. Check the time on your phone and try the newest code.");
      return;
    }
    setEnroll(null);
    router.refresh();
  }

  async function disable() {
    if (!confirm("Turn off two-factor authentication?")) return;
    setBusy(true);
    const supabase = supabaseBrowser();
    const { data } = await supabase.auth.mfa.listFactors();
    for (const f of data?.totp ?? []) {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
      if (error) setError(error.message);
    }
    setBusy(false);
    router.refresh();
  }

  if (enabled) {
    return (
      <div className="flex items-center justify-between">
        <Badge tone="success">On</Badge>
        <Button variant="danger" size="sm" onClick={disable} disabled={busy}>
          Turn off
        </Button>
      </div>
    );
  }

  if (enroll) {
    return (
      <form action={verify} className="grid grid-cols-1 gap-6 sm:grid-cols-[180px_1fr]">
        {/* Supabase returns the QR code as an SVG data URL. */}
        {/* biome-ignore lint/performance/noImgElement: data URL, nothing to optimise */}
        <img
          src={enroll.qr}
          alt="QR code for your authenticator app"
          className="h-44 w-44 rounded-[var(--radius-md)] border border-line p-2"
        />
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Scan the code with your authenticator app, or enter this key:{" "}
            <code className="text-ink">{enroll.secret}</code>
          </p>
          <Field label="6-digit code" htmlFor="totp-code" error={error ?? undefined}>
            <Input
              id="totp-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              className="max-w-40"
            />
          </Field>
          <Button type="submit" disabled={busy}>
            Turn on
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex items-center justify-between">
      <Badge tone="warning">Off</Badge>
      <div className="flex items-center gap-3">
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <Button onClick={start} disabled={busy}>
          Set up
        </Button>
      </div>
    </div>
  );
}
