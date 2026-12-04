import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@/ui/button";

export const metadata: Metadata = { title: "Reminders stopped", robots: { index: false } };

export default function RemindersStoppedPage() {
  return (
    <div className="mx-auto max-w-2xl px-5 py-32 text-center">
      <h1 className="font-display text-4xl font-medium">No more reminders</h1>
      <p className="mt-4 text-muted">
        We will not send you any more reminders about that bag. Your items are still saved if you change your
        mind.
      </p>
      <Link href="/cart" className={buttonClass("secondary", "lg", "mt-10")}>
        View your bag
      </Link>
    </div>
  );
}
