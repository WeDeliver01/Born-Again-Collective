import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { env } from "@/env";

/**
 * Signed tokens for links in emails (bag recovery, stop reminders). The key is derived from the
 * master key, so no extra secret is needed; rotating the master key retires old links, which is
 * fine for reminders that are only useful for a few days.
 */
let cachedKey: Buffer | undefined;
let cachedFrom: string | undefined;

function linkKey(): Buffer {
  const master = env().APP_ENCRYPTION_KEY;
  if (cachedKey && cachedFrom === master) return cachedKey;
  cachedKey = Buffer.from(hkdfSync("sha256", Buffer.from(master, "base64"), "", "bac:email-links", 32));
  cachedFrom = master;
  return cachedKey;
}

export function signLink(purpose: string, id: string): string {
  return createHmac("sha256", linkKey()).update(`${purpose}:${id}`).digest("base64url").slice(0, 32);
}

export function verifyLink(purpose: string, id: string, token: string | null | undefined): boolean {
  if (token?.length !== 32) return false;
  const expected = Buffer.from(signLink(purpose, id));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
