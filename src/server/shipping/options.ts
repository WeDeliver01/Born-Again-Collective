import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { Address, DeliveryMethod, DeliverySelection } from "@/db/schema/commerce";
import { freeShipping } from "@/server/cart/pricing";
import type { CartView } from "@/server/cart/service";
import { UserError } from "@/server/errors";
import { logger } from "@/server/logger";
import type { SettingValue } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { parcelsFor } from "./packing";
import { DOOR_NAME, pudoCheckoutRate, pudoDoorCheckoutRates } from "./pudo";
import type { Rate } from "./types";

const QUOTE_MINUTES = 30;
const LIVE_TIMEOUT_MS = 8_000;

export interface DeliveryOption {
  quoteId: string;
  method: DeliveryMethod;
  serviceCode: string;
  serviceName: string;
  amountCents: number;
  /** Price before a free-delivery rule applied. */
  listAmountCents: number;
  fallback: boolean;
  estimate: string | null;
  detail: string | null;
}

export function addressKey(a: Address | null, lockerId?: string): string {
  if (!a) return lockerId ? `locker:${lockerId}` : "none";
  const norm = [a.line1, a.line2 ?? "", a.suburb ?? "", a.city, a.province, a.postalCode, lockerId ?? ""]
    .map((s) => s.trim().toLowerCase())
    .join("|");
  return createHash("sha256").update(norm).digest("hex").slice(0, 32);
}

const withTimeout = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("Timed out")), ms))]);

export interface DeliveryChoices {
  options: DeliveryOption[];
  /** Why Pudo is not offered, when Pudo said the order cannot go in that locker. */
  pudoUnavailable: string | null;
}

/** Delivery choices for a cart and address. See `getDeliveryChoices`. */
export async function getDeliveryOptions(
  db: DbOrTx,
  cart: CartView,
  address: Address | null,
  opts: { lockerId?: string; lockerName?: string } = {},
): Promise<DeliveryOption[]> {
  return (await getDeliveryChoices(db, cart, address, opts)).options;
}

/**
 * Delivery choices for a cart and address. Live Pudo prices when Pudo answers in time,
 * the admin's flat rates when it does not, so checkout never stalls. Each option is stored as a
 * quote the order must reference, so the price charged is the price shown.
 */
export async function getDeliveryChoices(
  db: DbOrTx,
  cart: CartView,
  address: Address | null,
  opts: { lockerId?: string; lockerName?: string } = {},
): Promise<DeliveryChoices> {
  const [pickup, pudo, fallbackRates, freeRule] = await Promise.all([
    getSetting(db, "shipping.pickup"),
    getSetting(db, "shipping.pudo"),
    getSetting(db, "shipping.fallback_rates"),
    getSetting(db, "shipping.free_threshold"),
  ]);
  const rates: (Rate & { fallback: boolean; detail?: string })[] = [];
  let pudoUnavailable: string | null = null;
  if (pickup.enabled) {
    rates.push({
      method: "pickup",
      serviceCode: "pickup",
      serviceName: "Collect from our studio",
      amountCents: 0,
      fallback: false,
      detail: pickup.address,
    });
  }
  if (address && pudo.enabled) {
    const parcels = await parcelsFor(
      db,
      cart.lines.map((l) => ({
        productId: l.parentId ? null : l.productId,
        units: l.units,
        weightGrams: l.weightGrams,
      })),
    );
    if (opts.lockerId) {
      // With Pudo set up in Integrations: Pudo's live price for the box this order fits, plus the
      // store's markup. Without it, the admin's Pudo price, which is the price and not a fallback.
      let live: Awaited<ReturnType<typeof pudoCheckoutRate>> = null;
      let failed = false;
      try {
        live = await withTimeout(
          pudoCheckoutRate(db, { lockerId: opts.lockerId, parcels, correlationId: cart.id }),
          LIVE_TIMEOUT_MS,
        );
      } catch (err) {
        failed = true;
        logger.warn({ err, method: "pudo" }, "live delivery rate failed, using fallback");
      }
      if (live?.kind === "rate") rates.push({ ...live.rate, fallback: false, detail: opts.lockerName });
      else if (live?.kind === "unavailable") pudoUnavailable = live.reason;
      else rates.push({ ...fallbackRate("pudo", address, fallbackRates, opts.lockerName), fallback: failed });
    } else {
      // Pudo to the door, priced live to the address the customer typed. Without Pudo in
      // Integrations the admin's door price is the price; when Pudo does not answer (or has no
      // price for the address) it is a fallback, so checkout never stalls.
      let live: Rate[] | null = null;
      let failed = false;
      try {
        live = await withTimeout(
          pudoDoorCheckoutRates(db, { address, parcels, correlationId: cart.id }),
          LIVE_TIMEOUT_MS,
        );
      } catch (err) {
        failed = true;
        logger.warn({ err, method: "pudo_door" }, "live delivery rate failed, using fallback");
      }
      if (live?.length) rates.push(...live.map((r) => ({ ...r, fallback: false })));
      else
        rates.push({
          ...fallbackRate("pudo_door", address, fallbackRates),
          fallback: failed || live !== null,
        });
    }
  }
  const after = cart.totals.subtotalCents - cart.totals.discountCents;
  const couponFree = Boolean(cart.coupon?.ok && cart.coupon.freeShipping);
  // A locker price is for that locker; every other price is for the address.
  const keyFor = (method: DeliveryMethod) =>
    addressKey(address, method === "pudo" ? opts.lockerId : undefined);
  const expiresAt = new Date(Date.now() + QUOTE_MINUTES * 60_000);
  const priced = rates.map((r) => {
    const free = r.method !== "pickup" && (couponFree || freeShipping(freeRule, after, r.method).qualifies);
    return { ...r, amount: free ? 0 : r.amountCents };
  });
  // One insert for every option: each round trip to the database is felt at checkout.
  const ids = priced.length
    ? await db
        .insert(schema.checkoutQuotes)
        .values(
          priced.map((r) => ({
            cartId: cart.id,
            method: r.method,
            serviceCode: r.serviceCode,
            serviceName: r.serviceName,
            amountCents: r.amount,
            costCents: r.costCents ?? null,
            fallback: r.fallback,
            estimate: r.estimate ?? null,
            addressKey: keyFor(r.method),
            expiresAt,
          })),
        )
        .returning({ id: schema.checkoutQuotes.id })
    : [];
  const out: DeliveryOption[] = priced.map((r, i) => ({
    quoteId: ids[i]!.id,
    method: r.method,
    serviceCode: r.serviceCode,
    serviceName: r.serviceName,
    amountCents: r.amount,
    listAmountCents: r.amountCents,
    fallback: r.fallback,
    estimate: r.estimate ?? null,
    detail: r.detail ?? null,
  }));
  const options = out.sort(
    (a, b) =>
      (a.method === "pickup" ? 1 : 0) - (b.method === "pickup" ? 1 : 0) || a.amountCents - b.amountCents,
  );
  return { options, pudoUnavailable };
}

function fallbackRate(
  method: "pudo" | "pudo_door",
  address: Address,
  rates: SettingValue<"shipping.fallback_rates">,
  lockerName?: string,
): Rate & { fallback: boolean; detail?: string } {
  if (method === "pudo") {
    return {
      method,
      serviceCode: "pudo-flat",
      serviceName: "Pudo locker",
      amountCents: rates.pudoCents,
      fallback: true,
      estimate: "2 to 4 working days",
      detail: lockerName,
    };
  }
  return {
    method,
    serviceCode: "pudo-door-flat",
    serviceName: DOOR_NAME,
    amountCents:
      rates.doorByProvince[address.province as keyof typeof rates.doorByProvince] ?? rates.doorDefaultCents,
    fallback: true,
    estimate: "2 to 4 working days",
  };
}

/** The quote the customer picked, checked against the cart and address it was made for. */
export async function claimQuote(
  db: DbOrTx,
  quoteId: string,
  cartId: string,
  address: Address | null,
  locker?: { id: string; name: string; address: string },
): Promise<DeliverySelection> {
  const [q] = await db
    .select()
    .from(schema.checkoutQuotes)
    .where(
      and(
        eq(schema.checkoutQuotes.id, quoteId),
        eq(schema.checkoutQuotes.cartId, cartId),
        gt(schema.checkoutQuotes.expiresAt, new Date()),
      ),
    );
  if (!q) throw new UserError("Delivery prices have expired. Please choose delivery again.");
  if (
    q.method !== "pickup" &&
    q.addressKey !== addressKey(address, q.method === "pudo" ? locker?.id : undefined)
  ) {
    throw new UserError("Your address changed. Please choose delivery again.");
  }
  if (q.method === "pudo" && !locker) throw new UserError("Choose a Pudo locker.");
  return {
    method: q.method,
    serviceCode: q.serviceCode,
    serviceName: q.serviceName,
    amountCents: q.amountCents,
    ...(q.costCents !== null ? { costCents: q.costCents } : {}),
    fallback: q.fallback,
    estimate: q.estimate ?? undefined,
    locker: q.method === "pudo" ? locker : undefined,
  };
}
