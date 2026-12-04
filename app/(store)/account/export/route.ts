import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { exportCustomerData } from "@/server/customers/privacy";
import { getCustomer } from "@/server/customers/session";

/** The signed-in customer's own data, as a JSON download. */
export async function GET(request: Request) {
  const c = await getCustomer();
  if (!c) return NextResponse.redirect(new URL("/account/login?next=/account/details", request.url));
  const data = await exportCustomerData(getDb(), c.id);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="born-again-collective-my-data.json"`,
      "cache-control": "no-store",
    },
  });
}
