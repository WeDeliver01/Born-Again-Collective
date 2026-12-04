"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * A link that starts loading its whole page (data included) as soon as the pointer rests on it, a
 * finger touches it or it gets keyboard focus. By the time the click lands, the page is usually
 * there. Plain links only prefetch the page's loading shell.
 */
export function FastLink({
  onMouseEnter,
  onFocus,
  onTouchStart,
  children,
  ...props
}: ComponentProps<typeof Link>) {
  const router = useRouter();
  const warm = () => {
    if (typeof props.href === "string") router.prefetch(props.href, { kind: "full" });
  };
  return (
    <Link
      {...props}
      onMouseEnter={(e) => {
        warm();
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        warm();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        warm();
        onTouchStart?.(e);
      }}
    >
      {children}
      <PendingBar />
    </Link>
  );
}

/** A thin bar across the top of the window while this link's page is on its way. */
function PendingBar() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 origin-left animate-pulse bg-gold"
    />
  ) : null;
}
