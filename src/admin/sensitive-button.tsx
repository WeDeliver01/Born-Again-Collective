"use client";

import { useState, useTransition } from "react";
import { Button } from "@/ui/button";
import { ReauthDialog } from "./reauth-dialog";

type Result = { status: "reauth" } | { status: "done" | "error"; message: string };

/** A button for an action that needs a recent sign-in: asks for the password when the server says so, then retries. */
export function SensitiveButton({
  action,
  label,
  confirm,
  variant = "danger",
}: {
  action: () => Promise<Result>;
  label: string;
  confirm?: string;
  variant?: "danger" | "secondary" | "primary";
}) {
  const [pending, start] = useTransition();
  const [reauth, setReauth] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  function run() {
    setMessage(null);
    start(async () => {
      const r = await action();
      if (r.status === "reauth") setReauth(true);
      else setMessage({ ok: r.status === "done", text: r.message });
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-4">
      <Button
        variant={variant}
        disabled={pending}
        onClick={() => {
          if (!confirm || window.confirm(confirm)) run();
        }}
      >
        {pending ? "Working" : label}
      </Button>
      {message ? (
        <p role="status" className={message.ok ? "text-sm text-success" : "text-sm text-danger"}>
          {message.text}
        </p>
      ) : null}
      <ReauthDialog
        open={reauth}
        onCancel={() => setReauth(false)}
        onConfirmed={() => {
          setReauth(false);
          run();
        }}
      />
    </div>
  );
}
