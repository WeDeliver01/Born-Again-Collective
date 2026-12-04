import { getDb, schema } from "@/db/client";
import { audit } from "@/server/audit";
import { actorFor, getAdmin } from "@/server/auth/admin";
import { toCsv } from "@/server/catalog/csv";
import { customerQuery } from "@/server/customers/admin-query";

export async function GET(req: Request) {
  const admin = await getAdmin();
  if (!admin) return new Response("Not found", { status: 404 });
  const url = new URL(req.url);
  const { where, orderBy } = customerQuery(Object.fromEntries(url.searchParams));
  const rows = await getDb()
    .select()
    .from(schema.customers)
    .where(where)
    .orderBy(...orderBy)
    .limit(50_000);
  const csv = toCsv([
    [
      "email",
      "first_name",
      "last_name",
      "phone",
      "has_account",
      "whatsapp_opt_in",
      "orders",
      "total_spent",
      "last_order_at",
      "created_at",
    ],
    ...rows.map((c) => [
      c.email,
      c.firstName,
      c.lastName,
      c.phone,
      c.userId ? "yes" : "no",
      c.whatsappOptIn ? "yes" : "no",
      String(c.orderCount),
      (c.totalSpentCents / 100).toFixed(2),
      c.lastOrderAt?.toISOString() ?? "",
      c.createdAt.toISOString(),
    ]),
  ]);
  // Personal data leaving the system: record who took it and with which filters.
  await audit(getDb(), await actorFor(admin), {
    action: "customers.export",
    entityType: "customer",
    after: { rows: rows.length, filters: Object.fromEntries(url.searchParams) },
  });
  return new Response(`﻿${csv}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="customers-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}
