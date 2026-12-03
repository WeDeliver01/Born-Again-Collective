import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * AES-256-GCM encryption for integration credentials.
 *
 * Format: `v1.<keyId>.<iv>.<tag>.<ciphertext>` (base64url parts). `keyId` is the first 8 hex
 * characters of SHA-256 of the master key, so a value always names the key that sealed it and
 * rotation is: add the new key, keep the old one in APP_ENCRYPTION_KEYS_PREVIOUS, re-save.
 *
 * `context` is bound as additional authenticated data. A ciphertext sealed for "yoco" will not
 * open as "bobpay", so rows cannot be swapped in the database to leak one provider's secrets
 * through another provider's code path.
 */

const VERSION = "v1";

export interface Keyring {
  current: { id: string; key: Buffer };
  all: Map<string, Buffer>;
}

function parseKey(raw: string): Buffer {
  const key = Buffer.from(raw.trim(), "base64");
  if (key.length !== 32) {
    throw new Error("Encryption keys must be 32 bytes, base64 encoded (openssl rand -base64 32)");
  }
  return key;
}

export function keyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

export function buildKeyring(current: string, previous?: string): Keyring {
  const currentKey = parseKey(current);
  const all = new Map<string, Buffer>();
  for (const raw of (previous ?? "").split(",").filter((s) => s.trim())) {
    const k = parseKey(raw);
    all.set(keyId(k), k);
  }
  const id = keyId(currentKey);
  all.set(id, currentKey);
  return { current: { id, key: currentKey }, all };
}

export function seal(keyring: Keyring, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyring.current.key, iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    keyring.current.id,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ct.toString("base64url"),
  ].join(".");
}

export function open(keyring: Keyring, sealed: string, context: string): string {
  const parts = sealed.split(".");
  if (parts.length !== 5 || parts[0] !== VERSION) throw new Error("Unrecognised ciphertext format");
  const [, id, ivB64, tagB64, ctB64] = parts as [string, string, string, string, string];
  const key = keyring.all.get(id);
  if (!key) {
    throw new Error(`Ciphertext was sealed with key ${id}, which is not configured`);
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAAD(Buffer.from(context, "utf8"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString(
      "utf8",
    );
  } catch {
    throw new Error("Ciphertext failed authentication: wrong key, wrong context or tampered data");
  }
}

/** True when the value was sealed with a key other than the current one and should be re-saved. */
export function needsRotation(keyring: Keyring, sealed: string): boolean {
  return sealed.split(".")[1] !== keyring.current.id;
}

let cachedKeyring: Keyring | undefined;

export function appKeyring(): Keyring {
  if (!cachedKeyring) {
    const current = process.env.APP_ENCRYPTION_KEY;
    if (!current) throw new Error("APP_ENCRYPTION_KEY is not set");
    cachedKeyring = buildKeyring(current, process.env.APP_ENCRYPTION_KEYS_PREVIOUS);
  }
  return cachedKeyring;
}

export function resetKeyringCache(): void {
  cachedKeyring = undefined;
}
