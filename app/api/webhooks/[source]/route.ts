import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import "@/server/payments/register";
import "@/server/shipping/register";
import { verifySubscription } from "@/server/messaging/whatsapp";
import { hasWebhookSource, headersForInbox, receiveWebhook } from "@/server/payments/webhooks";
import { clientIp } from "@/server/request-ip";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

/** Meta checks a WhatsApp webhook URL once with a GET carrying our verify token. */
export async function GET(req: Request, ctx: { params: Promise<{ source: string }> }) {
  const { source } = await ctx.params;
  if (source !== "whatsapp") return NextResponse.json({ error: "not found" }, { status: 404 });
  const challenge = await verifySubscription(getDb(), new URL(req.url).searchParams);
  if (challenge === null) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return new Response(challenge, { headers: { "content-type": "text/plain" } });
}

/**
 * Payment, courier and WhatsApp notifications. The raw body is stored before anything else happens, then
 * verified and applied (src/server/payments/webhooks.ts). The status code tells the provider
 * whether to deliver again: 2xx done, 401 never, 5xx retry.
 */
export async function POST(req: Request, ctx: { params: Promise<{ source: string }> }) {
  const { source } = await ctx.params;
  if (!hasWebhookSource(source)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
  const body = await req.text();
  if (body.length > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
  const outcome = await receiveWebhook(getDb(), source, {
    headers: headersForInbox(req.headers),
    body,
    sourceIp: clientIp(req.headers),
  });
  return NextResponse.json({ status: outcome.status }, { status: outcome.httpStatus });
}
