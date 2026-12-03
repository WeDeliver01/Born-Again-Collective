"use client";

import { useActionState } from "react";
import { idleStore } from "./action-state";
import { trackOrderAction } from "./order-actions";

const input =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] focus:border-ink focus:outline-none";

export function TrackForm() {
  const [state, action, pending] = useActionState(trackOrderAction, idleStore);
  return (
    <form action={action} className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Order number</span>
        <input name="number" required placeholder="ORD-261203-0001" className={`${input} uppercase`} />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Email</span>
        <input name="email" type="email" required autoComplete="email" className={input} />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-full bg-ink text-[15px] font-medium text-paper disabled:opacity-40"
      >
        Find my order
      </button>
      {state.message ? <p className="text-[14px] text-danger">{state.message}</p> : null}
    </form>
  );
}
