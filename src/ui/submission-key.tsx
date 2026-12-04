"use client";

import { useEffect, useState } from "react";

function randomKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * A one-time key for a critical form (place order, pay, refund). Every submission of the same
 * attempt carries the same key, so the server runs it once however many times it is clicked; a
 * new key is made after each answer so the next attempt is treated as new. See
 * src/server/idempotency.ts.
 */
export function useSubmissionKey(lastResult: unknown): string {
  const [key, setKey] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new answer means a new attempt.
  useEffect(() => setKey(randomKey()), [lastResult]);
  return key;
}

export function SubmissionKey({ value }: { value: string }) {
  return <input type="hidden" name="idempotencyKey" value={value} />;
}
