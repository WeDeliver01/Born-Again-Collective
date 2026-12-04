"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";

/** The store-wide notice. A dismissed notice stays hidden on this device until its text changes. */
export function AnnouncementBar({
  id,
  text,
  linkLabel,
  linkUrl,
  dismissible,
}: {
  id: string;
  text: string;
  linkLabel: string;
  linkUrl: string;
  dismissible: boolean;
}) {
  const storageKey = `bac-announcement-${id}-${text.length}`;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    try {
      if (dismissible && localStorage.getItem(storageKey)) setHidden(true);
    } catch {
      // Storage can be blocked; the bar simply stays.
    }
  }, [dismissible, storageKey]);
  if (hidden) return null;
  const external = linkUrl.startsWith("https://");
  return (
    <div className="relative bg-ink px-10 py-2.5 text-center text-[13px] text-paper">
      <span>{text}</span>
      {linkUrl ? (
        <>
          {" "}
          {external ? (
            <a
              href={linkUrl}
              className="font-medium text-gold underline-offset-2 hover:underline"
              target="_blank"
              rel="noopener noreferrer"
            >
              {linkLabel || "Find out more"}
            </a>
          ) : (
            <Link href={linkUrl} className="font-medium text-gold underline-offset-2 hover:underline">
              {linkLabel || "Find out more"}
            </Link>
          )}
        </>
      ) : null}
      {dismissible ? (
        <button
          type="button"
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(storageKey, "1");
            } catch {
              // ignore
            }
          }}
          className="absolute top-1/2 right-3 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-paper/70 hover:bg-paper/10 hover:text-paper"
          aria-label="Dismiss announcement"
        >
          <X size={15} />
        </button>
      ) : null}
    </div>
  );
}
