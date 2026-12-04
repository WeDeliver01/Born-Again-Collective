"use client";

import { Heart } from "lucide-react";
import { useActionState, useEffect, useOptimistic, useTransition } from "react";
import { cn } from "@/ui/cn";
import { toggleWishlistAction } from "../account-actions";
import { idleStore } from "../action-state";

/** Save or unsave a product. Guests are taken to sign in first. */
export function WishlistButton({
  productId,
  saved,
  backTo,
  compact,
}: {
  productId: string;
  saved: boolean;
  backTo: string;
  compact?: boolean;
}) {
  const [state, action] = useActionState(toggleWishlistAction.bind(null, productId, backTo), idleStore);
  const [optimistic, setOptimistic] = useOptimistic(saved);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (state.redirect) window.location.assign(state.redirect);
  }, [state]);
  return (
    <button
      type="button"
      disabled={pending}
      aria-pressed={optimistic}
      onClick={() =>
        start(() => {
          setOptimistic(!optimistic);
          action();
        })
      }
      className={cn(
        "inline-flex items-center gap-2 text-[14px] transition disabled:opacity-60",
        compact
          ? "text-ink-soft hover:text-ink"
          : "h-12 rounded-full border border-line px-5 hover:border-ink",
      )}
    >
      <Heart size={17} strokeWidth={1.6} className={optimistic ? "fill-gold stroke-gold-deep" : ""} />
      {compact ? (optimistic ? "Remove" : "Save") : optimistic ? "Saved" : "Save for later"}
    </button>
  );
}
