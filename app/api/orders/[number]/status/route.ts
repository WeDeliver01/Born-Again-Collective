import { getDb } from "@/db/client";
import { isUserError } from "@/server/errors";
import { orderByToken } from "@/server/orders/create";
import { enforceLimit } from "@/server/rate-limit";

export const dynamic = "force-dynamic";

/**
 * The state of one order, for the order page to watch while it waits for a payment provider or an
 * EFT to be confirmed. Needs the order's private link token, like the page itself. Returns only a
 * version string, never order details: when it changes, the page fetches itself again.
 */
export async function GET(req: Request, { params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const headers = { "cache-control": "no-store" };
  try {
    await enforceLimit("orderStatus");
  } catch (err) {
    if (isUserError(err)) return Response.json({ error: "slow down" }, { status: 429, headers });
    throw err;
  }
  const order = token ? await orderByToken(getDb(), number, token) : null;
  if (!order) return Response.json({ error: "not found" }, { status: 404, headers });
  return Response.json(
    {
      version: `${order.status}:${order.paymentStatus}:${order.updatedAt.getTime()}`,
      settled: !["pending_payment", "awaiting_eft"].includes(order.status),
    },
    { headers },
  );
}
