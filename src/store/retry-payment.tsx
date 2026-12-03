"use client";

import { useActionState, useEffect } from "react";
import { idleStore } from "./action-state";
import { retryPaymentAction } from "./order-actions";

export function RetryPayment({ number, token }: { number: string; token: string }) {
  const [state, action, pending] = useActionState(retryPaymentAction.bind(null, number, token), idleStore);
  useEffect(() => {
    if (state.ok && state.redirect) window.location.assign(state.redirect);
  }, [state]);
  return (
    <form action={action} className="mt-5">
      <button
        type="submit"
        disabled={pending}
        className="h-12 rounded-full bg-ink px-8 text-[15px] font-medium text-paper disabled:opacity-40"
      >
        {pending ? "Opening payment…" : "Pay now"}
      </button>
      {!state.ok && state.message ? <p className="mt-2 text-[14px] text-danger">{state.message}</p> : null}
    </form>
  );
}
