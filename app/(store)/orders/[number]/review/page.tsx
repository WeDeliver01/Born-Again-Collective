import { inArray } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb, schema } from "@/db/client";
import { orderByToken } from "@/server/orders/create";
import { reviewableLines } from "@/server/reviews/service";
import { ReviewForm } from "@/store/review-form";
import { mediaSrc } from "@/ui/media";

export const metadata: Metadata = { title: "Review your order", robots: { index: false, follow: false } };

type Props = { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string }> };

export default async function ReviewPage({ params, searchParams }: Props) {
  const [{ number }, { t }] = await Promise.all([params, searchParams]);
  if (!t) notFound();
  const db = getDb();
  const order = await orderByToken(db, number, t);
  if (!order) notFound();
  const lines = await reviewableLines(db, order);
  const imageIds = lines.flatMap((l) => (l.imageId ? [l.imageId] : []));
  const media = imageIds.length
    ? await db.select().from(schema.media).where(inArray(schema.media.id, imageIds))
    : [];
  const ready = ["shipped", "delivered", "collected"].includes(order.status);
  const defaultName = `${order.firstName} ${order.lastName.slice(0, 1)}${order.lastName ? "." : ""}`.trim();
  return (
    <div className="mx-auto max-w-3xl px-5 pt-14 sm:px-8">
      <p className="text-[14px] text-muted">Order {order.number}</p>
      <h1 className="mt-1 font-display text-4xl font-medium sm:text-5xl">How did we do?</h1>
      <p className="mt-3 text-[15px] text-ink-soft">
        Your review helps others choose with confidence. Photos of the shirt on are especially helpful.
      </p>
      {!ready ? (
        <p className="mt-10 rounded-[var(--radius-lg)] bg-mist px-6 py-5 text-[15px]">
          You can review your order once it has reached you.
        </p>
      ) : (
        <ul className="mt-10 space-y-8">
          {lines.map((l) => {
            const m = media.find((x) => x.id === l.imageId);
            return (
              <li key={l.id} className="rounded-[var(--radius-lg)] border border-line p-6">
                <div className="mb-5 flex items-center gap-4">
                  <div className="h-20 w-16 shrink-0 overflow-hidden rounded-[var(--radius-sm)] bg-mist">
                    {m ? (
                      // biome-ignore lint/performance/noImgElement: thumbnail served pre-sized
                      <img src={mediaSrc(m, 320)} alt="" className="h-full w-full object-cover" />
                    ) : null}
                  </div>
                  <div>
                    <p className="text-[16px] font-medium">{l.title}</p>
                    {l.variant ? <p className="text-[13px] text-muted">{l.variant}</p> : null}
                  </div>
                </div>
                {l.review ? (
                  <p className="text-[15px] text-ink-soft">
                    Thank you for your review.{" "}
                    {l.review.status === "pending" ? "It will appear once we have read it." : ""}
                  </p>
                ) : (
                  <ReviewForm number={order.number} token={t} orderLineId={l.id} defaultName={defaultName} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
