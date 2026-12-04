"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Keeps a page in step with work that finishes elsewhere (a payment provider's notification, an
 * EFT confirmed in the admin). Asks `url` for a small `{ version, settled }` answer: often at
 * first, then less often, never while the tab is hidden, and straight away when the person comes
 * back to it. When the version changes the page re-renders in place, without a reload, so nothing
 * they typed or scrolled is lost. Stops once `settled` is true or after `stopAfterMs`.
 */
export function LiveRefresh({
  url,
  version,
  fastMs = 3_000,
  slowMs = 15_000,
  fastForMs = 60_000,
  stopAfterMs = 30 * 60_000,
}: {
  url: string;
  /** The version the page was rendered with. Leave out to take the first answer as the baseline. */
  version?: string;
  fastMs?: number;
  slowMs?: number;
  fastForMs?: number;
  stopAfterMs?: number;
}) {
  const router = useRouter();
  const seen = useRef<string | null>(version ?? null);
  if (version !== undefined) seen.current = version;

  useEffect(() => {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let busy = false;

    async function check() {
      if (stopped || busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const body = (await res.json()) as { version?: string; settled?: boolean };
          if (body.version && seen.current === null) seen.current = body.version;
          else if (body.version && body.version !== seen.current) {
            seen.current = body.version;
            router.refresh();
          }
          if (body.settled) stopped = true;
        } else if (res.status === 404) {
          stopped = true;
        }
      } catch {
        // Offline for a moment: try again on the next tick.
      } finally {
        busy = false;
      }
    }

    function schedule() {
      const age = Date.now() - started;
      if (stopped || age > stopAfterMs) return;
      timer = setTimeout(
        async () => {
          await check();
          schedule();
        },
        age < fastForMs ? fastMs : slowMs,
      );
    }

    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    if (seen.current === null) void check();
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }, [url, fastMs, slowMs, fastForMs, stopAfterMs, router]);

  return null;
}
