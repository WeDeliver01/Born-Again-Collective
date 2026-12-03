import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { type DbOrTx, schema } from "@/db/client";
import { buildParcels, type PackItem } from "./parcels";
import type { Parcel } from "./types";

/** Parcels for a set of items, using the store's active packaging. */
export async function parcelsFor(db: DbOrTx, items: PackItem[]): Promise<Parcel[]> {
  const ids = [...new Set(items.map((i) => i.productId).filter((x): x is string => Boolean(x)))];
  const [products, boxes] = await Promise.all([
    ids.length
      ? db
          .select({
            id: schema.products.id,
            lengthMm: schema.products.lengthMm,
            widthMm: schema.products.widthMm,
            heightMm: schema.products.heightMm,
          })
          .from(schema.products)
          .where(inArray(schema.products.id, ids))
      : Promise.resolve([]),
    db
      .select()
      .from(schema.packaging)
      .where(eq(schema.packaging.active, true))
      .orderBy(asc(schema.packaging.position)),
  ]);
  return buildParcels(items, products, boxes);
}

/** Parcels for an order's lines (add-ons are inside their gift box, so they add weight only). */
export async function parcelsForOrder(db: DbOrTx, orderId: string): Promise<Parcel[]> {
  const lines = await db.select().from(schema.orderLines).where(eq(schema.orderLines.orderId, orderId));
  return parcelsFor(
    db,
    lines.map((l) => ({
      productId: l.parentLineId ? null : l.productId,
      units: l.quantity - l.refundedQuantity,
      weightGrams: l.weightGrams,
    })),
  );
}
