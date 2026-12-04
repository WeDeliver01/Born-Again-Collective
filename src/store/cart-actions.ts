"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { recordEvent } from "@/server/analytics/events";
import { readCartId, writeCartId } from "@/server/cart/cookie";
import { addToCart, applyCouponCode, ensureCart, updateLineQuantity } from "@/server/cart/service";
import { limitStore, runStore, type StoreState } from "./action";

export async function addToCartAction(_: StoreState, form: FormData): Promise<StoreState> {
  const blocked = await limitStore("addToCart");
  if (blocked) return blocked;
  const addons: { variantId: string; quantity: number }[] = [];
  for (const [k, v] of form.entries()) {
    if (k.startsWith("addon.")) addons.push({ variantId: k.slice(6), quantity: Number(v) || 0 });
  }
  const quoteId = String(form.get("quoteId") ?? "");
  const date = String(form.get("date") ?? "");
  const result = await runStore(async (tx) => {
    const cartId = await ensureCart(tx, await readCartId());
    await addToCart(tx, cartId, {
      variantId: String(form.get("variantId") ?? ""),
      quantity: Number(form.get("quantity") ?? 1),
      baptism: quoteId || date ? { quoteId, date } : undefined,
      giftMessage: String(form.get("giftMessage") ?? "").trim() || undefined,
      addons,
    });
    await writeCartId(cartId);
    return "Added to your bag";
  });
  if (result.ok) {
    // Analytics is written after the answer has gone back, so the shopper never waits for it.
    const productId = String(form.get("productId") ?? "") || undefined;
    after(() => recordEvent("add_to_cart", { productId }));
    revalidatePath("/", "layout");
  }
  return result;
}

export async function updateLineAction(lineId: string, _: StoreState, form: FormData): Promise<StoreState> {
  const cartId = await readCartId();
  if (!cartId) return { ok: false, message: "Your bag has expired." };
  const result = await runStore(async (tx) => {
    await updateLineQuantity(tx, cartId, lineId, form.get("remove") ? 0 : Number(form.get("quantity")));
    return "Bag updated";
  });
  revalidatePath("/", "layout");
  return result;
}

export async function applyCouponAction(_: StoreState, form: FormData): Promise<StoreState> {
  const cartId = await readCartId();
  if (!cartId) return { ok: false, message: "Add something to your bag first." };
  const blocked = await limitStore("applyCoupon");
  if (blocked) return blocked;
  const result = await runStore((tx) =>
    applyCouponCode(tx, cartId, form.get("remove") ? "" : String(form.get("code") ?? "")),
  );
  revalidatePath("/cart");
  revalidatePath("/checkout");
  return result;
}
