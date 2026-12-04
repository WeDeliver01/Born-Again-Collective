import { beforeEach, describe, expect, it } from "vitest";
import { hitLimit, LIMITS, tooManyMessage } from "@/server/rate-limit";
import { resetTables, testDb } from "./helpers";

const db = testDb();

describe("rate limits", () => {
  beforeEach(() => resetTables(db, ["rate_limits"]));

  it("allows up to the limit in a window, then blocks, then resets in the next window", async () => {
    const { max, windowSeconds } = LIMITS.trackOrder;
    const t0 = new Date(Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds * 1000 + 1000);
    for (let i = 0; i < max; i++) expect((await hitLimit(db, "trackOrder", "1.2.3.4", t0)).ok).toBe(true);
    const blocked = await hitLimit(db, "trackOrder", "1.2.3.4", t0);
    expect(blocked).toMatchObject({ ok: false, count: max + 1 });
    expect(blocked.retryAfterSeconds).toBe(windowSeconds - 1);
    // Another address and another action are counted separately.
    expect((await hitLimit(db, "trackOrder", "5.6.7.8", t0)).ok).toBe(true);
    expect((await hitLimit(db, "applyCoupon", "1.2.3.4", t0)).ok).toBe(true);
    const next = new Date(t0.getTime() + windowSeconds * 1000);
    expect(await hitLimit(db, "trackOrder", "1.2.3.4", next)).toMatchObject({ ok: true, count: 1 });
  });

  it("words the wait in minutes", () => {
    expect(tooManyMessage(30)).toBe("Too many attempts. Please wait a minute and try again.");
    expect(tooManyMessage(14 * 60 + 5)).toBe("Too many attempts. Please wait 15 minutes and try again.");
  });
});
