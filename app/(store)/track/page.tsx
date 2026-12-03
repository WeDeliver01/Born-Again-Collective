import type { Metadata } from "next";
import { TrackForm } from "@/store/track-form";

export const metadata: Metadata = { title: "Track an order" };

export default function TrackPage() {
  return (
    <div className="mx-auto max-w-md px-5 py-24">
      <h1 className="font-display text-4xl font-medium">Track an order</h1>
      <p className="mt-3 mb-8 text-muted">
        Enter the order number from your email and the email address you ordered with.
      </p>
      <TrackForm />
    </div>
  );
}
