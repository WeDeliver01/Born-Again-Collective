import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/db/client";
import {
  getIntegrationCredentials,
  getIntegrationView,
  IntegrationInputError,
  saveIntegration,
} from "@/server/integrations/service";
import { actor, resetTables, testDb, testKeyring } from "./helpers";

const db = testDb();
const keyring = testKeyring();

describe("integration credentials", () => {
  beforeEach(() => resetTables(db, ["integration_configs", "audit_log"]));

  it("stores secrets encrypted and shows only a hint", async () => {
    const view = await saveIntegration(
      db,
      actor,
      "bobpay",
      {
        enabled: true,
        publicConfig: { accountCode: "ACC123" },
        secrets: { apiToken: "tok_supersecret_9876", passphrase: "my passphrase" },
      },
      keyring,
    );
    expect(view.configured).toBe(true);
    expect(view.secretHints).toEqual({ apiToken: "••••9876", passphrase: "••••rase" });
    expect(JSON.stringify(view)).not.toContain("supersecret");

    const [row] = await db
      .select()
      .from(schema.integrationConfigs)
      .where(eq(schema.integrationConfigs.integration, "bobpay"));
    expect(JSON.stringify(row)).not.toContain("supersecret");
    expect(JSON.stringify(row)).not.toContain("my passphrase");

    const creds = await getIntegrationCredentials(db, "bobpay", keyring);
    expect(creds?.config).toEqual({
      accountCode: "ACC123",
      apiToken: "tok_supersecret_9876",
      passphrase: "my passphrase",
    });
  });

  it("keeps saved secrets when a field is left blank", async () => {
    await saveIntegration(
      db,
      actor,
      "yoco",
      {
        enabled: true,
        publicConfig: {},
        secrets: { secretKey: "sk_live_1111", webhookSecret: "whsec_2222" },
      },
      keyring,
    );
    await saveIntegration(
      db,
      actor,
      "yoco",
      { enabled: true, publicConfig: {}, secrets: { secretKey: "", webhookSecret: "whsec_3333" } },
      keyring,
    );
    const creds = await getIntegrationCredentials(db, "yoco", keyring);
    expect(creds?.config).toEqual({ secretKey: "sk_live_1111", webhookSecret: "whsec_3333" });
  });

  it("will not switch on an integration with missing required fields", async () => {
    await expect(
      saveIntegration(
        db,
        actor,
        "yoco",
        { enabled: true, publicConfig: {}, secrets: { secretKey: "sk_live_1" } },
        keyring,
      ),
    ).rejects.toThrow(/Webhook signing secret/);
    const view = await saveIntegration(
      db,
      actor,
      "yoco",
      { enabled: false, publicConfig: {}, secrets: { secretKey: "sk_live_1" } },
      keyring,
    );
    expect(view.configured).toBe(false);
    expect(view.missing).toEqual(["Webhook signing secret"]);
  });

  it("returns no credentials while switched off", async () => {
    await saveIntegration(
      db,
      actor,
      "courier_guy",
      { enabled: false, publicConfig: {}, secrets: { apiKey: "k_123456" } },
      keyring,
    );
    expect(await getIntegrationCredentials(db, "courier_guy", keyring)).toBeNull();
  });

  it("clears a secret on request", async () => {
    await saveIntegration(
      db,
      actor,
      "courier_guy",
      { enabled: true, publicConfig: {}, secrets: { apiKey: "k_123456" } },
      keyring,
    );
    const view = await saveIntegration(
      db,
      actor,
      "courier_guy",
      { enabled: false, publicConfig: {}, secrets: {}, clearSecrets: ["apiKey"] },
      keyring,
    );
    expect(view.secretHints).toEqual({});
  });

  it("validates non-secret fields", async () => {
    await expect(
      saveIntegration(
        db,
        actor,
        "smtp",
        { enabled: false, publicConfig: { port: "abc", fromAddress: "nope" }, secrets: {} },
        keyring,
      ),
    ).rejects.toSatisfy((e: unknown) => {
      const err = e as IntegrationInputError;
      return (
        err.fieldErrors.port === "Must be a number" &&
        err.fieldErrors.fromAddress === "Must be an email address"
      );
    });
  });

  it("audits which secrets changed without recording their values", async () => {
    await saveIntegration(
      db,
      actor,
      "resend",
      {
        enabled: true,
        publicConfig: { fromAddress: "orders@example.com" },
        secrets: { apiKey: "re_topsecretvalue" },
      },
      keyring,
    );
    const audits = await db.select().from(schema.auditLog);
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain("topsecret");
    expect((audits[0]!.after as { secretsChanged: string[] }).secretsChanged).toEqual(["apiKey"]);
  });

  it("refuses unknown integrations", async () => {
    await expect(getIntegrationView(db, "paypal")).rejects.toBeInstanceOf(IntegrationInputError);
  });
});
