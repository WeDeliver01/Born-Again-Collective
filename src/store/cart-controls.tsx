"use client";

import { Minus, Plus, X } from "lucide-react";
import { useActionState, useEffect, useOptimistic, useRef } from "react";
import { cn } from "@/ui/cn";
import { idleStore, type StoreState } from "./action-state";
import { useBag } from "./bag-context";
import { applyCouponAction, updateLineAction } from "./cart-actions";

export function LineQuantity({ lineId, quantity, max }: { lineId: string; quantity: number; max: number }) {
  const bag = useBag();
  // The number changes as soon as a button is pressed. Prices and totals stay as the server last
  // confirmed them until it has recalculated the bag; a refused change falls back on its own.
  const [shown, setShown] = useOptimistic(quantity);
  const [state, action, pending] = useActionState(async (prev: StoreState, form: FormData) => {
    const next = form.get("remove") ? 0 : Number(form.get("quantity"));
    if (Number.isFinite(next)) {
      setShown(next);
      bag.bump(next - shown);
    }
    return updateLineAction(lineId, prev, form);
  }, idleStore);
  return (
    <div>
      <form action={action} className="flex flex-wrap items-center gap-3" aria-busy={pending}>
        <div className="inline-flex h-9 items-center rounded-full border border-line">
          <button
            type="submit"
            name="quantity"
            value={shown - 1}
            className="flex h-9 w-9 items-center justify-center"
            aria-label="One fewer"
          >
            <Minus size={14} />
          </button>
          <span className="w-7 text-center text-[14px] tabular-nums">{shown === 0 ? "…" : shown}</span>
          <button
            type="submit"
            name="quantity"
            value={shown + 1}
            disabled={shown >= max}
            className="flex h-9 w-9 items-center justify-center disabled:opacity-30"
            aria-label="One more"
          >
            <Plus size={14} />
          </button>
        </div>
        <button
          type="submit"
          name="remove"
          value="1"
          className="flex items-center gap-1 text-[13px] text-muted hover:text-ink"
        >
          <X size={14} /> {pending && shown === 0 ? "Removing…" : "Remove"}
        </button>
      </form>
      {!state.ok && state.message ? <p className="mt-2 text-[13px] text-danger">{state.message}</p> : null}
    </div>
  );
}

export function CouponForm({ applied }: { applied: { code: string; ok: boolean; message: string } | null }) {
  const [state, action, pending] = useActionState<StoreState, FormData>(applyCouponAction, idleStore);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok) ref.current?.reset();
  }, [state]);
  if (applied) {
    return (
      <form action={action} className="flex items-center justify-between text-[14px]">
        <span>
          Code <span className="font-medium">{applied.code}</span>
          <span className={cn("block text-[13px]", applied.ok ? "text-success" : "text-danger")}>
            {applied.message}
          </span>
        </span>
        <button
          type="submit"
          name="remove"
          value="1"
          className="text-[13px] text-muted underline"
          disabled={pending}
        >
          Remove
        </button>
      </form>
    );
  }
  return (
    <form ref={ref} action={action}>
      <div className="flex gap-2">
        <input
          name="code"
          placeholder="Discount code"
          aria-label="Discount code"
          autoCapitalize="characters"
          className="h-10 min-w-0 flex-1 rounded-full border border-line bg-paper px-4 text-[14px] uppercase focus:border-ink focus:outline-none"
        />
        <button
          type="submit"
          disabled={pending}
          className="h-10 rounded-full border border-ink px-4 text-[14px] font-medium disabled:opacity-40"
        >
          Apply
        </button>
      </div>
      {state.message ? (
        <p className={cn("mt-2 text-[13px]", state.ok ? "text-success" : "text-danger")}>{state.message}</p>
      ) : null}
    </form>
  );
}
