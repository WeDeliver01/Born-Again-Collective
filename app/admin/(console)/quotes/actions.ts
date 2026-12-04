"use server";

import { revalidatePath } from "next/cache";
import { runAdmin, str } from "@/admin/action";
import {
  createQuoteOrder,
  QUOTE_STATUSES,
  type QuoteOrderInput,
  type QuoteStatus,
  saveQuoteNotes,
  setQuoteStatus,
} from "@/server/quotes/service";

export async function quoteStatusAction(id: string, status: string, _: unknown) {
  const r = await runAdmin(async ({ tx, actor }) => {
    if (!(QUOTE_STATUSES as readonly string[]).includes(status))
      return { ok: false, message: "Unknown status." };
    await setQuoteStatus(tx, actor, id, status as QuoteStatus);
    return "Status updated.";
  });
  revalidatePath(`/admin/quotes/${id}`);
  revalidatePath("/admin/quotes");
  return r;
}

export async function quoteNotesAction(id: string, _: unknown, form: FormData) {
  const r = await runAdmin(async ({ tx, actor }) => {
    await saveQuoteNotes(tx, actor, id, str(form, "notes"));
    return "Notes saved.";
  });
  revalidatePath(`/admin/quotes/${id}`);
  return r;
}

/** Called by the quote builder with typed input, not a form. */
export async function sendQuoteAction(id: string, input: QuoteOrderInput) {
  const r = await runAdmin(async ({ tx, actor }) => {
    const o = await createQuoteOrder(tx, actor, id, input);
    return { ok: true, message: `Quote sent as order ${o.number}.`, redirect: `/admin/orders/${o.orderId}` };
  });
  revalidatePath(`/admin/quotes/${id}`);
  revalidatePath("/admin/quotes");
  return r;
}
