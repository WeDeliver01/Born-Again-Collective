import "server-only";
import { cookies } from "next/headers";
import { getDb, schema } from "@/db/client";
import { logger } from "@/server/logger";

export const SESSION_COOKIE = "bac_sid";
type EventType = (typeof schema.analyticsEvents.$inferInsert)["type"];

/**
 * Record an anonymous storefront event. The session id is a random value in a first-party cookie,
 * holding no personal data. Never throws: analytics must not break a sale.
 */
export async function recordEvent(
  type: EventType,
  data: { productId?: string; orderId?: string; path?: string } = {},
) {
  try {
    const jar = await cookies();
    let sid = jar.get(SESSION_COOKIE)?.value;
    if (!sid || !/^[0-9a-f-]{36}$/.test(sid)) {
      sid = crypto.randomUUID();
      try {
        jar.set(SESSION_COOKIE, sid, {
          httpOnly: true,
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
          path: "/",
          maxAge: 60 * 30,
        });
      } catch {
        // Cookies are read-only while rendering; the event is still useful without a stable id.
      }
    }
    const productId = data.productId && /^[0-9a-f-]{36}$/.test(data.productId) ? data.productId : null;
    await getDb()
      .insert(schema.analyticsEvents)
      .values({
        type,
        sessionId: sid,
        productId,
        orderId: data.orderId ?? null,
        path: data.path?.slice(0, 200) ?? null,
      });
  } catch (err) {
    logger.warn({ err, type }, "analytics event not recorded");
  }
}
