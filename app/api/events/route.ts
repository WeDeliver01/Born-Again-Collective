import { z } from "zod";
import { getDb } from "@/db/client";
import { recordEvent } from "@/server/analytics/events";
import { hitLimit } from "@/server/rate-limit";
import { clientIp } from "@/server/request-ip";

const body = z.object({
  type: z.enum(["visit", "product_view", "checkout_start"]),
  productId: z.uuid().optional(),
  path: z.string().max(200).optional(),
});

/** Beacon endpoint for page views. Only view events can be sent from the browser. */
export async function POST(req: Request) {
  const limit = await hitLimit(getDb(), "analyticsEvent", clientIp(req.headers) ?? "unknown").catch(
    () => null,
  );
  if (limit && !limit.ok)
    return new Response(null, { status: 429, headers: { "retry-after": String(limit.retryAfterSeconds) } });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 204 });
  await recordEvent(parsed.data.type, { productId: parsed.data.productId, path: parsed.data.path });
  return new Response(null, { status: 204 });
}
