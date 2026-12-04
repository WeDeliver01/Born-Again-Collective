"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import { orderByToken } from "@/server/orders/create";
import { submitReview } from "@/server/reviews/service";
import { limitStore, runStore, type StoreState } from "./action";

export async function submitReviewAction(
  number: string,
  token: string,
  orderLineId: string,
  _: StoreState,
  form: FormData,
): Promise<StoreState> {
  const blocked = await limitStore("submitReview");
  if (blocked) return blocked;
  const order = await orderByToken(getDb(), number, token);
  if (!order) return { ok: false, message: "This link is not valid.", at: Date.now() };
  const r = await runStore(async (tx) => {
    const saved = await submitReview(
      tx,
      order,
      orderLineId,
      {
        rating: String(form.get("rating") ?? "") as unknown as number,
        title: String(form.get("title") ?? ""),
        body: String(form.get("body") ?? ""),
        name: String(form.get("name") ?? ""),
      },
      form.getAll("photos").filter((f): f is File => f instanceof File),
    );
    return saved.status === "approved"
      ? "Thank you. Your review is live."
      : "Thank you. Your review will appear once we have read it.";
  });
  if (r.ok) revalidatePath(`/orders/${number}/review`);
  return r;
}
