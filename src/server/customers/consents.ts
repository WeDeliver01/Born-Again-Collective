import { type DbOrTx, schema } from "@/db/client";

/** Record a consent given or withdrawn. The customer row keeps the current state. */
export async function recordConsent(
  db: DbOrTx,
  customerId: string,
  kind: "terms" | "whatsapp",
  granted: boolean,
  source: "checkout" | "account" | "admin",
  ip?: string | null,
) {
  await db.insert(schema.consents).values({ customerId, kind, granted, source, ip: ip ?? null });
}
