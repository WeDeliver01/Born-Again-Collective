import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import { once, submissionKey } from "@/server/idempotency";
import { resetTables, testDb } from "./helpers";

const db = testDb();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("submit once", () => {
  beforeEach(() => resetTables(db, ["idempotency_keys"]));

  it("runs a double submission once and gives both the same answer", async () => {
    let runs = 0;
    const work = async () => {
      runs++;
      await sleep(300);
      return { ok: true, message: "Order placed", redirect: `/pay/${runs}` };
    };
    const [a, b] = await Promise.all([once(db, "order:c1:k1", work), once(db, "order:c1:k1", work)]);
    expect(runs).toBe(1);
    expect(a).toEqual(b);
    expect(b.redirect).toBe("/pay/1");
  });

  it("returns the stored answer to a late repeat without running again", async () => {
    let runs = 0;
    const work = async () => ({ ok: true, message: `run ${++runs}` });
    await once(db, "refund:o1:k1", work);
    expect(await once(db, "refund:o1:k1", work)).toEqual({ ok: true, message: "run 1" });
    expect(runs).toBe(1);
  });

  it("lets go of the key when the first attempt fails, so a corrected form can go through", async () => {
    let runs = 0;
    const failing = async () => ({ ok: false, message: `bad ${++runs}` });
    expect((await once(db, "order:c2:k1", failing)).message).toBe("bad 1");
    expect((await once(db, "order:c2:k1", async () => ({ ok: true, message: "fine" }))).message).toBe("fine");
    await expect(
      once(db, "order:c3:k1", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.select().from(schema.idempotencyKeys)).toHaveLength(1);
  });

  it("treats different keys as different submissions", async () => {
    let runs = 0;
    const work = async () => ({ ok: true, message: String(++runs) });
    await once(db, "refund:o1:a", work);
    await once(db, "refund:o1:b", work);
    expect(runs).toBe(2);
  });

  it("tells a repeat to wait when the first attempt is still running at the deadline", async () => {
    const slow = once(db, "pay:n1:k1", async () => {
      await sleep(800);
      return { ok: true, message: "done" };
    });
    await sleep(50);
    const repeat = await once(db, "pay:n1:k1", async () => ({ ok: true, message: "second" }), {
      waitMs: 200,
    });
    expect(repeat.ok).toBe(false);
    expect((await slow).message).toBe("done");
  });

  it("accepts only well formed keys from a form", () => {
    const form = (v: string) => {
      const f = new FormData();
      f.set("idempotencyKey", v);
      return f;
    };
    expect(submissionKey(form("6f1c2a54-9b1e-4a77-8d3e-0c4b8f1a2d33"))).toBe(
      "6f1c2a54-9b1e-4a77-8d3e-0c4b8f1a2d33",
    );
    expect(submissionKey(form(""))).toBeNull();
    expect(submissionKey(form("short"))).toBeNull();
    expect(submissionKey(form("x:y; drop table"))).toBeNull();
  });
});
