import { and, desc, gte, lte, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { audit } from "@/server/audit";
import { actorFor, getAdmin } from "@/server/auth/admin";
import { toCsv } from "@/server/catalog/csv";

export async function GET(req: Request) {
  const admin = await getAdmin();
  if (!admin) return new Response("Not found", { status: 404 });
  const url = new URL(req.url);
  const where: SQL[] = [];
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from))
    where.push(gte(schema.orders.createdAt, new Date(`${from}T00:00:00+02:00`)));
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to))
    where.push(lte(schema.orders.createdAt, new Date(`${to}T23:59:59+02:00`)));
  const rows = await getDb()
    .select()
    .from(schema.orders)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(schema.orders.createdAt))
    .limit(20_000);
  const rand = (c: number) => (c / 100).toFixed(2);
  const csv = toCsv([
    [
      "number",
      "created_at",
      "status",
      "payment_status",
      "payment_method",
      "email",
      "first_name",
      "last_name",
      "phone",
      "delivery",
      "subtotal",
      "discount",
      "shipping",
      "vat",
      "total",
      "refunded",
      "coupon",
    ],
    ...rows.map((o) => [
      o.number,
      o.createdAt.toISOString(),
      o.status,
      o.paymentStatus,
      o.paymentMethod ?? "",
      o.email,
      o.firstName,
      o.lastName,
      o.phone,
      o.delivery?.serviceName ?? "",
      rand(o.subtotalCents),
      rand(o.discountCents),
      rand(o.shippingCents),
      rand(o.taxCents),
      rand(o.totalCents),
      rand(o.refundedCents),
      o.couponCode ?? "",
    ]),
  ]);
  // Personal data leaving the system: record who took it and with which filters.
  await audit(getDb(), await actorFor(admin), {
    action: "orders.export",
    entityType: "order",
    after: { rows: rows.length, filters: Object.fromEntries(url.searchParams) },
  });
  return new Response(`﻿${csv}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
