"use client";

import { ShoppingBag } from "lucide-react";
import { createContext, type ReactNode, useContext, useOptimistic } from "react";
import { FastLink } from "@/ui/fast-link";

interface BagState {
  count: number;
  /**
   * Show a change to the bag count straight away. Only valid inside a transition (a form action):
   * when the action finishes, the count returns to what the server confirmed, so a failed change
   * rolls itself back.
   */
  bump: (by: number) => void;
}

const BagContext = createContext<BagState>({ count: 0, bump: () => {} });

export function BagProvider({ count, children }: { count: number; children: ReactNode }) {
  const [shown, bump] = useOptimistic(count, (current, by: number) => Math.max(0, current + by));
  return <BagContext value={{ count: shown, bump }}>{children}</BagContext>;
}

export function useBag(): BagState {
  return useContext(BagContext);
}

export function BagLink() {
  const { count } = useBag();
  return (
    <FastLink
      href="/cart"
      className="relative flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
      aria-label={`Bag, ${count} ${count === 1 ? "item" : "items"}`}
    >
      <ShoppingBag size={19} strokeWidth={1.6} />
      {count > 0 ? (
        <span className="absolute top-1 right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold px-1 text-[11px] font-semibold text-ink">
          {count}
        </span>
      ) : null}
    </FastLink>
  );
}
