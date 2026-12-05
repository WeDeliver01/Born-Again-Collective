import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import type { Address, DeliveryMethod, DeliverySelection } from "@/db/schema/commerce";
import { viaCache } from "@/server/cache";
import { freeShipping } from "@/server/cart/pricing";
import type { CartView } from "@/server/cart/service";
import { UserError } from "@/server/errors";
import { logger } from "@/server/logger";
import { getSetting } from "@/server/settings/service";
import { parcelsFor } from "./packing";
import "./register";
import { rateProviders } from "./providers";
import { pudoCheckoutRate, pudoDoorCheckoutRates } from "./pudo";
import type { Rate } from "./types";

const QUOTE_MINUTES = 30;
const LIVE_TIMEOUT_MS = 8_000;
/** How long a live courier price is reused for the same parcels and address. */
const RATE_CACHE_MS = 10 * 60_000;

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
 * Delivery choices for a cart and address. Live courier prices when the courier answers in time,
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
  if (address) {
    const parcels = await parcelsFor(
      db,
      cart.lines.map((l) => ({
        productId: l.parentId ? null : l.productId,
        units: l.units,
        weightGrams: l.weightGrams,
      })),
    );
    const declared = cart.totals.subtotalCents - cart.totals.discountCents;
    // Pudo to the door is priced to the typed address, so it is only asked for when the customer is
    // looking at delivery to their door (no locker chosen). Asked alongside the courier, not after it.
    const door: Promise<Rate[]> =
      pudo.enabled && pudo.doorDelivery && !opts.lockerId
        ? withTimeout(
            pudoDoorCheckoutRates(db, { address, parcels, correlationId: cart.id }),
            LIVE_TIMEOUT_MS,
          )
            .then((r) => r ?? [])
            .catch((err) => {
              logger.warn({ err, method: "pudo_door" }, "live delivery rate failed, door option left out");
              return [];
            })
        : Promise.resolve([]);
    for (const provider of rateProviders()) {
      if (provider.method === "pudo") continue;
      let live: Rate[] | null = null;
      try {
        const request = { address, lockerId: opts.lockerId, parcels, declaredValueCents: declared };
        // The same parcels to the same address cost the same for a while, so a customer who goes
        // back and forth at checkout (or the next customer in that suburb with the same box) does
        // not wait on the courier again. Only real answers are kept; a failure is asked again.
        const fingerprint = createHash("sha256").update(JSON.stringify(request)).digest("base64url");
        live = await withTimeout(
          viaCache(db, `rates:${provider.method}:${fingerprint}`, [], RATE_CACHE_MS, async () => {
            const r = await provider.rates(db, { ...request, correlationId: cart.id });
            if (!r?.length) throw new Error("No live rates");
            return r;
          }),
          LIVE_TIMEOUT_MS,
        );
      } catch (err) {
        logger.warn({ err, method: provider.method }, "live delivery rate failed, using fallback");
      }
      if (live?.length) rates.push(...live.map((r) => ({ ...r, fallback: false })));
      else rates.push(fallbackRate(provider.method, address, fallbackRates, opts.lockerName));
    }
    // A courier not set up at all still gets the admin's flat rate.
    if (!rates.some((r) => r.method === "courier_guy"))
      rates.push(fallbackRate("courier_guy", address, fallbackRates));
    if (pudo.enabled && opts.lockerId) {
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
    }
    rates.push(...(await door).map((r) => ({ ...r, fallback: false })));
  }
  const after = cart.totals.subtotalCents - cart.totals.discountCents;
  const couponFree = Boolean(cart.coupon?.ok && cart.coupon.freeShipping);
  // A locker price is for that locker; every other price is for the address.
  const keyFor = (method: DeliveryMethod) =>
    addressKey(address, method === "pudo" ? opts.lockerId : undefined);
  const expiresAt = new Date(Date.now() + QUOTE_MINUTES * 60_000);
  const priced = rates.map((r) => {
    // The free delivery rule's "Pudo" covers both the locker and the door.
    const ruleMethod = r.method === "pudo_door" ? "pudo" : r.method;
    const free = r.method !== "pickup" && (couponFree || freeShipping(freeRule, after, ruleMethod).qualifies);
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
  method: "courier_guy" | "pudo",
  address: Address,
  rates: {
    courierGuyDefaultCents: number;
    courierGuyByProvince: Partial<Record<string, number>>;
    pudoCents: number;
  },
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
    serviceCode: "tcg-flat",
    serviceName: "The Courier Guy, door to door",
    amountCents: rates.courierGuyByProvince[address.province] ?? rates.courierGuyDefaultCents,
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
