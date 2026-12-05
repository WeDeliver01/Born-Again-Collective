import { and, asc, count, desc, eq, notInArray, type SQL } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/admin/action-form";
import { getDb, schema } from "@/db/client";
import { SHIPMENT_STATUSES, type ShipmentStatus } from "@/db/schema/fulfilment";
import { webhookUrl } from "@/server/payments/webhooks";
import { CARRIER_NAMES, SHIPMENT_STATUS_LABELS } from "@/server/shipping/shipments";
import { buttonClass } from "@/ui/button";
import { Field, Input } from "@/ui/form";
import { formatDateTime } from "@/ui/format";
import { Badge, Card, CardHeader, EmptyState, PageHeader } from "@/ui/surface";
import { DataTable, Td } from "@/ui/table";
import { deletePackagingAction, savePackagingAction } from "./actions";

export const metadata: Metadata = { title: "Shipping" };

const T = schema;
type Box = typeof T.packaging.$inferSelect;

function BoxFields({ box, prefix }: { box?: Box; prefix: string }) {
  const id = (n: string) => `${prefix}-${n}`;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 lg:grid-cols-8">
      <Field label="Name" htmlFor={id("name")} className="sm:col-span-2">
        <Input id={id("name")} name="name" defaultValue={box?.name} placeholder="Tee mailer" />
      </Field>
      <Field label="Length (cm)" htmlFor={id("length")}>
        <Input
          id={id("length")}
          name="length"
          inputMode="decimal"
          defaultValue={box ? box.lengthMm / 10 : ""}
        />
      </Field>
      <Field label="Width (cm)" htmlFor={id("width")}>
        <Input id={id("width")} name="width" inputMode="decimal" defaultValue={box ? box.widthMm / 10 : ""} />
      </Field>
      <Field label="Height (cm)" htmlFor={id("height")}>
        <Input
          id={id("height")}
          name="height"
          inputMode="decimal"
          defaultValue={box ? box.heightMm / 10 : ""}
        />
      </Field>
      <Field label="Holds up to (kg)" htmlFor={id("maxWeight")}>
        <Input
          id={id("maxWeight")}
          name="maxWeight"
          inputMode="decimal"
          defaultValue={box ? box.maxWeightGrams / 1000 : ""}
        />
      </Field>
      <Field label="Empty weight (g)" htmlFor={id("emptyWeight")}>
        <Input
          id={id("emptyWeight")}
          name="emptyWeight"
          inputMode="numeric"
          defaultValue={box?.emptyWeightGrams ?? 100}
        />
      </Field>
      <label className="flex items-end gap-2 pb-2.5 text-sm">
        <input type="checkbox" name="active" defaultChecked={box?.active ?? true} className="accent-ink" /> In
        use
      </label>
    </div>
  );
}

type Search = { status?: string };

export default async function Shipping({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const db = getDb();
  const where: SQL[] = [];
  if (sp.status === "open") where.push(notInArray(T.shipments.status, ["delivered", "cancelled"]));
  else if (sp.status && (SHIPMENT_STATUSES as readonly string[]).includes(sp.status))
    where.push(eq(T.shipments.status, sp.status as ShipmentStatus));
  const [shipments, boxes, [openCount]] = await Promise.all([
    db
      .select({ s: T.shipments, number: T.orders.number, name: T.orders.firstName, last: T.orders.lastName })
      .from(T.shipments)
      .innerJoin(T.orders, eq(T.orders.id, T.shipments.orderId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(T.shipments.bookedAt))
      .limit(100),
    db.select().from(T.packaging).orderBy(asc(T.packaging.position), asc(T.packaging.name)),
    db
      .select({ n: count() })
      .from(T.shipments)
      .where(notInArray(T.shipments.status, ["delivered", "cancelled"])),
  ]);
  const filters = [
    { label: "All", value: undefined },
    { label: `On the way (${openCount?.n ?? 0})`, value: "open" },
    { label: "Delivered", value: "delivered" },
    { label: "Problems", value: "failed" },
    { label: "Cancelled", value: "cancelled" },
  ];

  return (
    <>
      <PageHeader
        title="Shipping"
        description="Parcels on their way, the boxes you pack in, and how tracking reaches the store. Delivery prices and pickup are in Business rules."
        action={
          <Link href="/admin/rules#Shipping" className={buttonClass("secondary")}>
            Delivery prices
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        {filters.map((f) => (
          <Link
            key={f.label}
            href={f.value ? `/admin/shipping?status=${f.value}` : "/admin/shipping"}
            className={`rounded-full border px-3.5 py-1.5 text-[13px] ${sp.status === f.value ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}
          >
            {f.label}
          </Link>
        ))}
      </div>
      <Card>
        {shipments.length ? (
          <DataTable head={["Booked", "Order", "Courier", "Tracking", "Status", "Last checked"]}>
            {shipments.map(({ s, number, name, last }) => (
              <tr key={s.id} className="hover:bg-mist/60">
                <Td className="whitespace-nowrap text-muted">{formatDateTime(s.bookedAt)}</Td>
                <Td>
                  <Link href={`/admin/orders/${s.orderId}`} className="font-medium hover:underline">
                    {number}
                  </Link>
                  <div className="text-[12px] text-muted">
                    {name} {last}
                  </div>
                </Td>
                <Td>{CARRIER_NAMES[s.provider] ?? s.serviceName}</Td>
                <Td className="font-mono text-[12px]">{s.trackingReference ?? ""}</Td>
                <Td>
                  <Badge
                    tone={
                      s.status === "delivered"
                        ? "success"
                        : s.status === "failed" || s.status === "cancelled"
                          ? "danger"
                          : "gold"
                    }
                  >
                    {SHIPMENT_STATUS_LABELS[s.status]}
                  </Badge>
                </Td>
                <Td className="text-[13px] text-muted">
                  {s.lastTrackedAt ? formatDateTime(s.lastTrackedAt) : ""}
                </Td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <EmptyState title="No shipments">
            Shipments appear here when you book a courier from an order.
          </EmptyState>
        )}
      </Card>

      <Card className="mt-10">
        <CardHeader
          title="Boxes"
          description="Orders are packed into the smallest box that takes their weight and size. Without boxes, one parcel is sized from the products' own dimensions."
        />
        <div className="divide-y divide-line">
          {boxes.map((b) => (
            <div key={b.id} className="space-y-3 px-6 py-5">
              <ActionForm
                action={savePackagingAction.bind(null, b.id)}
                submitLabel="Save"
                variant="secondary"
              >
                <BoxFields box={b} prefix={b.id} />
              </ActionForm>
              <ActionForm
                action={deletePackagingAction.bind(null, b.id)}
                submitLabel="Remove box"
                variant="danger"
                confirm={`Remove ${b.name}?`}
              />
            </div>
          ))}
          <div className="px-6 py-6">
            <h3 className="mb-3 text-[15px] font-medium">Add a box</h3>
            <ActionForm action={savePackagingAction.bind(null, null)} submitLabel="Add box">
              <BoxFields prefix="new" />
            </ActionForm>
          </div>
        </div>
      </Card>

      <Card className="mt-10">
        <CardHeader title="Tracking updates" />
        <div className="space-y-3 px-6 py-5 text-sm text-ink-soft">
          <p>
            Courier Guy shipments are checked automatically on the schedule set in Business rules, Courier
            bookings. For updates as they happen, add a tracking webhook in the ShipLogic portal:
          </p>
          <p>
            URL: <code className="font-mono text-[13px] break-all text-ink">{webhookUrl("shiplogic")}</code>
          </p>
          <p>
            Auth key: the same value you saved as the tracking webhook auth key under Integrations, The
            Courier Guy.
          </p>
          <p>
            Pudo parcels booked from an order are checked on the same schedule. Parcels booked elsewhere (the
            Pudo portal, other couriers) are tracked on the courier's own site. Mark them delivered from the
            order when they arrive.
          </p>
        </div>
      </Card>
    </>
  );
}
