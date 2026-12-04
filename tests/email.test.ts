import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schema } from "@/db/client";
import { resetEnvCache } from "@/env";
import { resetKeyringCache } from "@/server/crypto/secretbox";
import { saveIntegration } from "@/server/integrations/service";
import { sendTestTemplate } from "@/server/notifications/admin";
import { sendEmailJob } from "@/server/notifications/handler";
import { renderTemplate, TEMPLATES } from "@/server/notifications/templates";
import { updateSetting } from "@/server/settings/service";
import { COMMERCE_TABLES } from "./fixtures";
import { actor, randomKey, resetTables, testDb } from "./helpers";

const db = testDb();
const job = { id: 1, type: "notify.email", payload: {}, attempts: 1, maxAttempts: 8 };

describe("email templates", () => {
  it("escapes customer text and keeps prepared blocks", () => {
    const r = renderTemplate(
      { subject: "Hi {{firstName}}", body: "Hello {{firstName}}\n\n{{orderSummary}}\n\nSee {{orderUrl}}" },
      {
        firstName: "<b>Ann</b>",
        orderSummary: "<table><tr><td>x</td></tr></table>",
        orderUrl: "https://shop.example/orders/1",
      },
      { name: "Store", supportEmail: "" },
      { orderSummary: "x" },
    );
    expect(r.subject).toBe("Hi <b>Ann</b>");
    expect(r.html).toContain("&lt;b&gt;Ann&lt;/b&gt;");
    expect(r.html).toContain("<table><tr><td>x</td></tr></table>");
    expect(r.html).toContain('<a href="https://shop.example/orders/1"');
    expect(r.text).toContain("Hello <b>Ann</b>\n\nx\n\nSee");
  });
});

describe("email job", () => {
  beforeAll(() => {
    process.env.APP_ENCRYPTION_KEY = randomKey();
    process.env.APP_URL = "https://shop.example";
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
    resetEnvCache();
    resetKeyringCache();
  });
  beforeEach(() => resetTables(db, COMMERCE_TABLES));
  afterEach(() => vi.unstubAllGlobals());

  it("logs a failure and warns when no provider is set up, without retrying", async () => {
    await sendEmailJob({ template: "test", to: "owner@example.com" }, { db, job });
    const [log] = await db.select().from(schema.notificationsLog);
    expect(log).toMatchObject({ status: "failed", recipient: "owner@example.com" });
    expect((await db.select().from(schema.systemEvents))[0]!.message).toMatch(/No email provider/);
  });

  it("sends through Resend and records the message id", async () => {
    await saveIntegration(db, actor, "resend", {
      enabled: true,
      publicConfig: { fromAddress: "orders@shop.example", fromName: "Shop" },
      secrets: { apiKey: "re_secret_123456" },
    });
    await updateSetting(db, actor, "store.profile", {
      name: "Born Again Collective",
      tagline: "",
      supportEmail: "help@shop.example",
      supportPhone: "",
      whatsappNumber: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      province: "",
      postalCode: "",
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await sendEmailJob({ template: "test", toStaff: true }, { db, job });
    const [log] = await db.select().from(schema.notificationsLog);
    expect(log).toMatchObject({
      status: "sent",
      provider: "resend",
      providerMessageId: "msg_1",
      recipient: "help@shop.example",
    });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer re_secret_123456");
    const [call] = await db.select().from(schema.apiCallLog);
    expect(JSON.stringify(call)).not.toContain("re_secret_123456");
  });

  it("retries when the provider refuses", async () => {
    await saveIntegration(db, actor, "resend", {
      enabled: true,
      publicConfig: { fromAddress: "orders@shop.example" },
      secrets: { apiKey: "re_secret_123456" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 })),
    );
    await expect(sendEmailJob({ template: "test", to: "a@b.co" }, { db, job })).rejects.toThrow(
      /domain not verified/,
    );
  });
});

describe("test sends", () => {
  beforeAll(() => {
    process.env.APP_ENCRYPTION_KEY = randomKey();
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test";
    resetEnvCache();
    resetKeyringCache();
  });
  beforeEach(() => resetTables(db, COMMERCE_TABLES));
  afterEach(() => vi.unstubAllGlobals());

  it("sends every template to a chosen address through Resend", async () => {
    await saveIntegration(db, actor, "resend", {
      enabled: true,
      publicConfig: { fromAddress: "orders@shop.example", fromName: "Shop" },
      secrets: { apiKey: "re_secret_123456" },
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "msg_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const t of TEMPLATES)
      await sendTestTemplate(db, t.key, "https://shop.example", "tester@example.com");
    expect(fetchMock).toHaveBeenCalledTimes(TEMPLATES.length);
    const logs = await db.select().from(schema.notificationsLog);
    expect(logs).toHaveLength(TEMPLATES.length);
    expect(logs.every((l) => l.status === "sent" && l.recipient === "tester@example.com")).toBe(true);
    const bodies = fetchMock.mock.calls.map((c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body)));
    expect(bodies.every((b) => String(b.subject).startsWith("[Test] "))).toBe(true);
  });
});
