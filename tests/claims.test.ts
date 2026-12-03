import { describe, expect, it } from "vitest";
import { secondsSinceAuthentication } from "@/server/auth/claims";

describe("secondsSinceAuthentication", () => {
  const now = 1_800_000_000;
  it("uses the most recent interactive sign-in", () => {
    expect(
      secondsSinceAuthentication(
        {
          sub: "u",
          amr: [
            { method: "password", timestamp: now - 3_000 },
            { method: "totp", timestamp: now - 60 },
          ],
        },
        now,
      ),
    ).toBe(60);
  });
  it("ignores non-interactive methods", () => {
    expect(
      secondsSinceAuthentication({ sub: "u", amr: [{ method: "token_refresh", timestamp: now }] }, now),
    ).toBe(Number.POSITIVE_INFINITY);
  });
  it("treats missing amr as never authenticated", () => {
    expect(secondsSinceAuthentication({ sub: "u" }, now)).toBe(Number.POSITIVE_INFINITY);
  });
});
