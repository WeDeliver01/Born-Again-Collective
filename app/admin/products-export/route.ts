import { getDb } from "@/db/client";
import { getAdmin } from "@/server/auth/admin";
import { exportProductsCsv } from "@/server/catalog/csv";

export async function GET() {
  if (!(await getAdmin())) return new Response("Not found", { status: 404 });
  const csv = await exportProductsCsv(getDb());
  const date = new Date().toISOString().slice(0, 10);
  return new Response(`﻿${csv}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="products-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
