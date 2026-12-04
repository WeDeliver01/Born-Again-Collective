import { getDb } from "@/db/client";
import { audit } from "@/server/audit";
import { actorFor, getAdmin } from "@/server/auth/admin";
import { exportCustomerData } from "@/server/customers/privacy";
import { isUserError } from "@/server/errors";

/** A customer's data as JSON, for answering a POPIA access request. The download is audited. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await getAdmin();
  if (!admin) return new Response("Not found", { status: 404 });
  const { id } = await params;
  const db = getDb();
  try {
    const data = await exportCustomerData(db, id, { includeInternal: true });
    await audit(db, await actorFor(admin), {
      action: "customer.export",
      entityType: "customer",
      entityId: id,
    });
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="customer-${id.slice(0, 8)}.json"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (isUserError(err)) return new Response("Not found", { status: 404 });
    throw err;
  }
}
