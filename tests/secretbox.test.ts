import { describe, expect, it } from "vitest";
import { buildKeyring, needsRotation, open, seal } from "@/server/crypto/secretbox";
import { randomKey } from "./helpers";

describe("secretbox", () => {
  it("round-trips a value", () => {
    const k = buildKeyring(randomKey());
    const sealed = seal(k, "sk_live_abc123", "integration:yoco");
    expect(sealed).not.toContain("sk_live");
    expect(open(k, sealed, "integration:yoco")).toBe("sk_live_abc123");
  });

  it("uses a fresh IV every time", () => {
    const k = buildKeyring(randomKey());
    expect(seal(k, "same", "c")).not.toBe(seal(k, "same", "c"));
  });

  it("refuses a value opened under a different context", () => {
    const k = buildKeyring(randomKey());
    const sealed = seal(k, "secret", "integration:yoco");
    expect(() => open(k, sealed, "integration:bobpay")).toThrow(/authentication/);
  });

  it("detects tampering", () => {
    const k = buildKeyring(randomKey());
    const parts = seal(k, "secret", "c").split(".");
    const ct = Buffer.from(parts[4]!, "base64url");
    ct[0] = ct[0]! ^ 0xff;
    parts[4] = ct.toString("base64url");
    expect(() => open(k, parts.join("."), "c")).toThrow(/authentication/);
  });

  it("opens values sealed with a previous key and flags them for rotation", () => {
    const oldKey = randomKey();
    const before = buildKeyring(oldKey);
    const sealed = seal(before, "secret", "c");
    const after = buildKeyring(randomKey(), oldKey);
    expect(open(after, sealed, "c")).toBe("secret");
    expect(needsRotation(after, sealed)).toBe(true);
    expect(needsRotation(after, seal(after, "secret", "c"))).toBe(false);
  });

  it("names the missing key instead of failing obscurely", () => {
    const sealed = seal(buildKeyring(randomKey()), "secret", "c");
    expect(() => open(buildKeyring(randomKey()), sealed, "c")).toThrow(/not configured/);
  });

  it("rejects keys that are not 32 bytes", () => {
    expect(() => buildKeyring(Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
  });
});
