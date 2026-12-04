import { cn } from "./cn";

/** A grey placeholder block shown while a page's data arrives. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-[var(--radius-sm)] bg-mist", className)} />;
}

/** Announced once to screen readers while the page loads. */
export function LoadingNote() {
  return (
    <p role="status" className="sr-only">
      Loading
    </p>
  );
}
