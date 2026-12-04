"use client";

import { Star } from "lucide-react";
import { useActionState, useState } from "react";
import { cn } from "@/ui/cn";
import { idleStore } from "./action-state";
import { submitReviewAction } from "./review-actions";

const inputCls =
  "w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none aria-[invalid=true]:border-danger";
const LABELS = ["", "Poor", "Fair", "Good", "Very good", "Excellent"];

export function ReviewForm({
  number,
  token,
  orderLineId,
  defaultName,
}: {
  number: string;
  token: string;
  orderLineId: string;
  defaultName: string;
}) {
  const [state, action, pending] = useActionState(
    submitReviewAction.bind(null, number, token, orderLineId),
    idleStore,
  );
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const e = state.fieldErrors ?? {};
  if (state.ok)
    return (
      <p className="text-[15px] text-success" role="status">
        {state.message}
      </p>
    );
  const shown = hover || rating;
  return (
    <form action={action} className="space-y-4" noValidate>
      <fieldset>
        <legend className="mb-1.5 text-[13px] text-ink-soft">Your rating</legend>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: hover only previews; the radios carry keyboard input */}
        <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer p-0.5" onMouseEnter={() => setHover(n)}>
              <input
                type="radio"
                name="rating"
                value={n}
                checked={rating === n}
                onChange={() => setRating(n)}
                className="peer sr-only"
              />
              <Star
                size={28}
                strokeWidth={1.4}
                className={cn(
                  "transition peer-focus-visible:outline-2",
                  n <= shown ? "fill-gold stroke-gold-deep" : "stroke-muted",
                )}
              />
              <span className="sr-only">
                {n} {n === 1 ? "star" : "stars"}
              </span>
            </label>
          ))}
          <span className="ml-2 text-[14px] text-ink-soft">{LABELS[shown]}</span>
        </div>
        {e.rating ? <p className="mt-1 text-[12px] text-danger">{e.rating}</p> : null}
      </fieldset>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Headline (optional)</span>
        <input name="title" maxLength={120} className={cn(inputCls, "h-12")} />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Your review</span>
        <textarea
          name="body"
          rows={4}
          maxLength={3000}
          aria-invalid={e.body ? true : undefined}
          placeholder="Fit, feel, print, how it washed"
          className={cn(inputCls, "py-3")}
        />
        {e.body ? <span className="mt-1 block text-[12px] text-danger">{e.body}</span> : null}
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-ink-soft">Name shown with your review</span>
          <input name="name" defaultValue={defaultName} maxLength={60} className={cn(inputCls, "h-12")} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-ink-soft">Photos (optional, up to 3)</span>
          <input
            name="photos"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
            multiple
            className="block w-full pt-2.5 text-[14px] file:mr-3 file:rounded-full file:border file:border-line file:bg-paper file:px-4 file:py-2 file:text-[13px]"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={pending}
          className="h-12 rounded-full bg-ink px-8 text-[15px] font-medium text-paper disabled:opacity-40"
        >
          {pending ? "Sending" : "Post review"}
        </button>
        {!state.ok && state.message ? (
          <p role="alert" className="text-[14px] text-danger">
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
