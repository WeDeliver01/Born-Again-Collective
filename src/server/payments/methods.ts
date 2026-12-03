import { inArray } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { PaymentMethod } from "@/db/schema/commerce";
import { getSetting } from "@/server/settings/service";

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  yoco: "Card",
  bobpay: "BobPay (instant EFT, card and more)",
  eft: "Manual EFT",
};

/** Payment methods a customer can choose right now: gateways switched on, EFT once bank details exist. */
export async function availablePaymentMethods(db: DbOrTx): Promise<PaymentMethod[]> {
  const rows = await db
    .select({
      integration: schema.integrationConfigs.integration,
      enabled: schema.integrationConfigs.enabled,
    })
    .from(schema.integrationConfigs)
    .where(inArray(schema.integrationConfigs.integration, ["yoco", "bobpay"]));
  const bank = await getSetting(db, "store.eft_bank_details");
  const out: PaymentMethod[] = [];
  if (rows.find((r) => r.integration === "yoco")?.enabled) out.push("yoco");
  if (rows.find((r) => r.integration === "bobpay")?.enabled) out.push("bobpay");
  if (bank.accountNumber && bank.bank) out.push("eft");
  return out;
}
