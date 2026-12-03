import { z } from "zod";
import { recordEvent } from "@/server/analytics/events";

const body = z.object({
  type: z.enum(["visit", "product_view", "checkout_start"]),
  productId: z.uuid().optional(),
  path: z.string().max(200).optional(),
});

/** Beacon endpoint for page views. Only view events can be sent from the browser. */
export async function POST(req: Request) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 204 });
  await recordEvent(parsed.data.type, { productId: parsed.data.productId, path: parsed.data.path });
  return new Response(null, { status: 204 });
}
