import { Star } from "lucide-react";
import type { productReviews } from "@/server/reviews/service";
import { formatDateTime } from "@/ui/format";
import { mediaSrc } from "@/ui/media";

export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex" role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={size}
          strokeWidth={1.4}
          className={n <= Math.round(value) ? "fill-gold stroke-gold-deep" : "stroke-muted/60"}
        />
      ))}
    </span>
  );
}

export function ReviewsSection({ data }: { data: Awaited<ReturnType<typeof productReviews>> }) {
  if (!data.count) return null;
  return (
    <section id="reviews" className="mt-24 scroll-mt-24 border-t border-line pt-14">
      <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <h2 className="font-display text-3xl font-medium">Reviews</h2>
        <p className="flex items-center gap-3 text-[15px]">
          <Stars value={data.average} size={18} />
          <span>
            {data.average.toFixed(1)} from {data.count} {data.count === 1 ? "review" : "reviews"}
          </span>
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-x-12 gap-y-10 md:grid-cols-2">
        {data.reviews.map((r) => (
          <li key={r.id} className="space-y-3">
            <Stars value={r.rating} />
            {r.title ? <p className="text-[16px] font-medium">{r.title}</p> : null}
            <p className="text-[15px] leading-relaxed whitespace-pre-line text-ink-soft">{r.body}</p>
            {r.photos.length ? (
              <div className="flex gap-2">
                {r.photos.map((m) => (
                  <a key={m.id} href={mediaSrc(m, 1280)} target="_blank" rel="noreferrer" className="block">
                    {/* biome-ignore lint/performance/noImgElement: served pre-sized from /media */}
                    <img
                      src={mediaSrc(m, 320)}
                      alt={m.alt}
                      loading="lazy"
                      className="h-24 w-20 rounded-[var(--radius-sm)] object-cover"
                    />
                  </a>
                ))}
              </div>
            ) : null}
            <p className="text-[13px] text-muted">
              {r.name}
              {r.verified ? " · Verified buyer" : ""} · {formatDateTime(r.createdAt).split(",")[0]}
            </p>
            {r.reply ? (
              <div className="border-l-2 border-gold pl-4 text-[14px] text-ink-soft">
                <p className="mb-1 text-[12px] font-medium tracking-[0.14em] text-gold-deep uppercase">
                  Our reply
                </p>
                {r.reply}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
