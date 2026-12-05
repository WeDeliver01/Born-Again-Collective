import type { DeliveryMethod } from "@/db/schema/commerce";

export interface Parcel {
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  /** Box name, shown on the courier's waybill. */
  description?: string;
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
