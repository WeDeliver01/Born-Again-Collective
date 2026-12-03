import type { RateProvider } from "./types";

/** Couriers with live rates. Filled in by the courier integrations. */
const providers: RateProvider[] = [];

export function rateProviders(): RateProvider[] {
  return providers;
}

export function registerRateProvider(p: RateProvider) {
  if (!providers.some((x) => x.method === p.method)) providers.push(p);
}
