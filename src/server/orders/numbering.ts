import { sql } from "drizzle-orm";
import type { DbOrTx } from "@/db/client";
import { getSetting } from "@/server/settings/service";

/** YYMMDD in South African time, so orders placed after 22:00 UTC get the right day. */
export function sastDay(d = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-ZA", {
    timeZone: "Africa/Johannesburg",
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}${get("month")}${get("day")}`;
}

/**
 * Next number for the day, e.g. ORD-261203-0001. The counter row is upserted atomically, so two
 * checkouts at the same moment can never get the same number.
 */
export async function nextNumber(
  db: DbOrTx,
  kind: "order" | "quote" = "order",
  now = new Date(),
): Promise<string> {
  const day = sastDay(now);
  const key = kind === "order" ? day : `Q${day}`;
  const [row] = await db.execute<{ last: number }>(
    sql`INSERT INTO order_counters (day, last) VALUES (${key}, 1)
        ON CONFLICT (day) DO UPDATE SET last = order_counters.last + 1
        RETURNING last`,
  );
  const prefix = kind === "order" ? (await getSetting(db, "orders.numbering")).prefix : "QR";
  return `${prefix}-${day}-${String(row!.last).padStart(4, "0")}`;
}
