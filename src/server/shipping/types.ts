import type { DbOrTx } from "@/db/client";
import type { Address, DeliveryMethod } from "@/db/schema/commerce";

export interface Parcel {
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  /** Box name, shown on the courier's waybill. */
  description?: string;
}

export interface RateRequest {
  address: Address | null;
  /** For locker delivery: the chosen locker's id. */
  lockerId?: string;
  parcels: Parcel[];
  declaredValueCents: number;
  correlationId: string;
}

export interface Rate {
  method: DeliveryMethod;
  serviceCode: string;
  serviceName: string;
  amountCents: number;
  /** What the courier charges us, when it differs from what the customer pays (a markup). */
  costCents?: number;
  estimate?: string;
}

/** A courier the checkout can ask for live prices. Returns null when not set up or switched off. */
export interface RateProvider {
  method: Exclude<DeliveryMethod, "pickup" | "pudo_door">;
  rates(db: DbOrTx, req: RateRequest): Promise<Rate[] | null>;
}
