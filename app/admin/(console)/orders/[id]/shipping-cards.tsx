import { asc, desc, eq, inArray } from "drizzle-orm";
import { ActionForm } from "@/admin/action-form";
import { getDb, schema } from "@/db/client";
import { getIntegrationCredentials } from "@/server/integrations/service";
import { getSetting } from "@/server/settings/service";
import { courierGuyRates } from "@/server/shipping/courier-guy";
import { parcelsForOrder } from "@/server/shipping/packing";
import { type PudoQuote, pudoDoorQuoteForOrder, pudoQuoteForOrder } from "@/server/shipping/pudo";
import { CARRIER_NAMES, SHIPMENT_STATUS_LABELS } from "@/server/shipping/shipments";
import type { Rate } from "@/server/shipping/types";
import { Field, Input, Select } from "@/ui/form";
import { formatDateTime, formatMoney } from "@/ui/format";
import { Badge, Card, CardHeader } from "@/ui/surface";
import {
  bookCourierAction,
  bookPudoAction,
  cancelShipmentAction,
  manualShipmentAction,
  setStatusAction,
  trackNowAction,
} from "../actions";

type Order = typeof schema.orders.$inferSelect;

const fmtParcel = (p: {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightGrams: number;
  description?: string;
}) =>
  `${p.description ? `${p.description}, ` : ""}${Math.round(p.lengthMm / 10)} × ${Math.round(p.widthMm / 10)} × ${Math.round(p.heightMm / 10)} cm, ${(p.weightGrams / 1000).toFixed(1)} kg`;

/** Getting a paid order out of the door: courier booking, a shipment booked elsewhere, or collection. */
export async function FulfilmentCard({ order: o }: { order: Order }) {
  const hasActiveShipment = (
    await getDb()
      .select({ status: schema.shipments.status })
      .from(schema.shipments)
      .where(eq(schema.shipments.orderId, o.id))
  ).some((s) => s.status !== "cancelled");
  const steps =
    o.status === "processing" && o.delivery?.method === "pickup"
      ? [{ status: "ready_for_pickup", label: "Mark ready to collect" }]
      : o.status === "ready_for_pickup"
        ? [{ status: "collected", label: "Mark collected" }]
        : o.status === "shipped"
          ? [{ status: "delivered", label: "Mark delivered" }]
          : [];
  const canShip = o.status === "processing" && o.delivery?.method !== "pickup" && !hasActiveShipment;
  if (!steps.length && !canShip) return null;

  const db = getDb();
  const isCourier = o.delivery?.method === "courier_guy";
  const locker = o.delivery?.method === "pudo" ? o.delivery.locker : undefined;
  const door = o.delivery?.method === "pudo_door" ? o.shippingAddress : null;
  const isPudo = Boolean(locker || door);
  const pudoTo = locker
    ? `${locker.name}${locker.address ? `, ${locker.address}` : ""}`
    : door
      ? `the customer's door, ${[door.line1, door.suburb, door.city, door.postalCode].filter(Boolean).join(", ")}`
      : "";
  let pudoReady = false;
  let pudoQuote: PudoQuote | null = null;
  let pudoOrigin: { origin: "collect" | "dropoff"; originLockerId: string } | null = null;
  let rates: Rate[] = [];
  let parcels: Awaited<ReturnType<typeof parcelsForOrder>> = [];
  let courierReady = false;
  let defaultCode = "";
  if (canShip && isCourier) {
    const [creds, booking] = await Promise.all([
      getIntegrationCredentials(db, "courier_guy"),
      getSetting(db, "shipping.booking"),
    ]);
    courierReady = Boolean(creds);
    parcels = await parcelsForOrder(db, o.id);
    defaultCode =
      o.delivery?.serviceCode && !o.delivery.serviceCode.endsWith("-flat")
        ? o.delivery.serviceCode
        : booking.defaultServiceCode;
    if (courierReady && o.shippingAddress)
      rates =
        (await courierGuyRates(db, {
          address: o.shippingAddress,
          parcels,
          declaredValueCents: o.subtotalCents - o.discountCents,
          correlationId: o.number,
        }).catch(() => null)) ?? [];
  }

  if (canShip && isPudo) {
    const [creds, setting] = await Promise.all([
      getIntegrationCredentials(db, "pudo"),
      getSetting(db, "shipping.pudo"),
    ]);
    pudoReady = Boolean(creds);
    pudoOrigin = setting;
    parcels = await parcelsForOrder(db, o.id);
    if (pudoReady)
      pudoQuote = await (locker
        ? pudoQuoteForOrder(db, o.id, locker.id)
        : pudoDoorQuoteForOrder(db, o.id)
      ).catch(() => null);
  }
  const paid = o.shippingCents;

  return (
    <Card>
      <CardHeader
        title="Fulfilment"
        description={
          canShip && locker
            ? pudoReady
              ? `Pudo locker: ${locker.name} (${locker.id}).`
              : `Pudo locker: ${locker.name}. Book it in the Pudo portal, then record the tracking number below.`
            : canShip && door
              ? pudoReady
                ? "Pudo to the customer's door."
                : "Pudo to the customer's door. Switch on Pudo in Integrations to book from here, or book it in the Pudo portal and record the tracking number below."
              : undefined
        }
      />
      <div className="space-y-8 px-6 py-6">
        {canShip && isCourier ? (
          courierReady ? (
            <section className="space-y-3">
              <h3 className="text-[15px] font-medium">Book The Courier Guy</h3>
              <p className="text-[13px] text-muted">
                {parcels.length === 1 ? "1 parcel" : `${parcels.length} parcels`}:{" "}
                {parcels.map(fmtParcel).join("; ")}. Set up boxes in Shipping to change how orders are packed.
                The customer paid {formatMoney(o.shippingCents)} for delivery.
              </p>
              <ActionForm
                action={bookCourierAction.bind(null, o.id)}
                submitLabel="Book courier"
                variant="gold"
                confirm="Book The Courier Guy for this order?"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Service" htmlFor="serviceCode">
                    {rates.length ? (
                      <Select
                        id="serviceCode"
                        name="serviceCode"
                        defaultValue={
                          rates.some((r) => r.serviceCode === defaultCode)
                            ? defaultCode
                            : rates[0]!.serviceCode
                        }
                      >
                        {rates.map((r) => (
                          <option key={r.serviceCode} value={r.serviceCode}>
                            {r.serviceName.replace("The Courier Guy, ", "")} · {formatMoney(r.amountCents)}
                            {r.estimate ? ` · ${r.estimate}` : ""}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        id="serviceCode"
                        name="serviceCode"
                        defaultValue={defaultCode}
                        placeholder="ECO"
                      />
                    )}
                  </Field>
                  <Field label="Note for the driver at delivery (optional)" htmlFor="instructions">
                    <Input id="instructions" name="instructions" maxLength={240} />
                  </Field>
                </div>
                {!rates.length ? (
                  <p className="text-[13px] text-muted">
                    Live prices did not load, so enter a ShipLogic service level code. ShipLogic will still
                    price it.
                  </p>
                ) : null}
              </ActionForm>
            </section>
          ) : (
            <p className="text-sm text-muted">
              Switch on The Courier Guy in Integrations to book from here, or record a shipment you booked
              elsewhere below.
            </p>
          )
        ) : null}

        {canShip && isPudo && pudoReady ? (
          <section className="space-y-3">
            <h3 className="text-[15px] font-medium">Book Pudo</h3>
            <div className="space-y-1 text-[13px] text-muted">
              <p>
                To {pudoTo}. {parcels.length === 1 ? "1 parcel" : `${parcels.length} parcels`}:{" "}
                {parcels.map(fmtParcel).join("; ")}.
              </p>
              {pudoQuote?.kind === "price" ? (
                <p>
                  Pudo charges {formatMoney(pudoQuote.price.costCents)} now
                  {pudoQuote.price.boxName
                    ? ` for a ${pudoQuote.price.boxName} box`
                    : door
                      ? ` for ${pudoQuote.price.serviceName}`
                      : ""}
                  . The customer paid {formatMoney(paid)} for delivery
                  {paid >= pudoQuote.price.costCents
                    ? `, so you keep ${formatMoney(paid - pudoQuote.price.costCents)}.`
                    : `, ${formatMoney(pudoQuote.price.costCents - paid)} less than Pudo's price.`}
                  {o.delivery?.costCents
                    ? ` At checkout Pudo's price was ${formatMoney(o.delivery.costCents)}.`
                    : ""}
                </p>
              ) : pudoQuote?.kind === "unavailable" ? (
                <p className="text-danger">
                  {pudoQuote.reason} Send it by courier and record it below instead.
                </p>
              ) : (
                <p>Pudo's price did not load. You can still book; Pudo prices it when it books.</p>
              )}
              <p>
                {pudoOrigin?.origin === "dropoff"
                  ? `You drop the parcel at locker ${pudoOrigin.originLockerId}. The drop-off PIN shows here after booking.`
                  : "A Pudo courier collects the parcel from the store address in Store profile."}
              </p>
            </div>
            {pudoQuote?.kind !== "unavailable" ? (
              <ActionForm
                action={bookPudoAction.bind(null, o.id)}
                submitLabel="Book Pudo"
                variant="gold"
                confirm={`Book Pudo to ${locker ? locker.name : "the customer's door"} for this order?`}
              />
            ) : null}
          </section>
        ) : null}

        {canShip ? (
          <section className="space-y-3">
            <h3 className="text-[15px] font-medium">Record a shipment booked elsewhere</h3>
            <ActionForm
              action={manualShipmentAction.bind(null, o.id)}
              submitLabel="Mark shipped"
              variant="secondary"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Courier" htmlFor="carrier">
                  <Select
                    id="carrier"
                    name="carrier"
                    defaultValue={o.delivery?.method?.startsWith("pudo") ? "pudo" : "courier_guy"}
                  >
                    <option value="pudo">Pudo</option>
                    <option value="courier_guy">The Courier Guy</option>
                    <option value="other">Other</option>
                  </Select>
                </Field>
                <Field label="Courier name, if other" htmlFor="carrierName">
                  <Input id="carrierName" name="carrierName" placeholder="PostNet, Aramex" />
                </Field>
                <Field label="Tracking number" htmlFor="trackingReference">
                  <Input id="trackingReference" name="trackingReference" />
                </Field>
                <Field label="Tracking link (optional)" htmlFor="trackingUrl">
                  <Input id="trackingUrl" name="trackingUrl" type="url" placeholder="https://" />
                </Field>
              </div>
            </ActionForm>
          </section>
        ) : null}

        {steps.length ? (
          <div className="flex flex-wrap gap-3">
            {steps.map((s) => (
              <ActionForm
                key={s.status}
                action={setStatusAction.bind(null, o.id, s.status)}
                submitLabel={s.label}
                variant="secondary"
              />
            ))}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/** Every shipment on the order, with tracking history and the actions each allows. */
export async function ShipmentsCard({ orderId }: { orderId: string }) {
  const db = getDb();
  const shipments = await db
    .select()
    .from(schema.shipments)
    .where(eq(schema.shipments.orderId, orderId))
    .orderBy(desc(schema.shipments.bookedAt));
  if (!shipments.length) return null;
  const events = await db
    .select()
    .from(schema.shipmentEvents)
    .where(
      inArray(
        schema.shipmentEvents.shipmentId,
        shipments.map((s) => s.id),
      ),
    )
    .orderBy(asc(schema.shipmentEvents.occurredAt));
  return (
    <Card>
      <CardHeader title="Shipments" />
      <ul className="divide-y divide-line">
        {shipments.map((s) => {
          const evs = events.filter((e) => e.shipmentId === s.id).reverse();
          // A booking placeholder: claimed for the courier, not answered yet. A shipment recorded by
          // hand has a tracking number and no courier id, and is not one.
          const pendingBooking = !s.providerShipmentId && !s.trackingReference && s.status === "booked";
          const pin =
            s.provider === "pudo" ? (s.raw as { pincode?: string; dropoffLocker?: string } | null) : null;
          const margin =
            s.chargedCents && s.quotedCents !== null && s.status !== "cancelled"
              ? s.quotedCents - s.chargedCents
              : null;
          return (
            <li key={s.id} className="space-y-3 px-6 py-5 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {CARRIER_NAMES[s.provider] ?? s.serviceName}
                    {s.serviceCode ? (
                      <span className="font-normal text-muted"> · {s.serviceCode}</span>
                    ) : null}
                  </p>
                  <p className="font-mono text-[12px] text-muted">
                    {pendingBooking ? "Booking in progress" : (s.trackingReference ?? "No tracking number")}
                  </p>
                  <p className="text-[12px] text-muted">
                    Booked {formatDateTime(s.bookedAt)}
                    {s.chargedCents ? ` · courier charge ${formatMoney(s.chargedCents)}` : ""}
                    {margin !== null
                      ? margin >= 0
                        ? ` · you keep ${formatMoney(margin)}`
                        : ` · ${formatMoney(-margin)} under the courier's charge`
                      : ""}
                    {s.lastTrackedAt ? ` · checked ${formatDateTime(s.lastTrackedAt)}` : ""}
                  </p>
                  {pin?.pincode && s.status === "booked" ? (
                    <p className="text-[13px]">
                      Drop-off PIN <span className="font-mono font-medium">{pin.pincode}</span>
                      {pin.dropoffLocker ? ` at locker ${pin.dropoffLocker}` : ""}
                    </p>
                  ) : null}
                </div>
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
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {s.provider === "courier_guy" && s.providerShipmentId ? (
                  <a
                    href={`/admin/shipments/${s.id}/label`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    Print label
                  </a>
                ) : null}
                {s.provider === "pudo" && s.providerShipmentId ? (
                  <>
                    <a
                      href={`/admin/shipments/${s.id}/label`}
                      target="_blank"
                      rel="noreferrer"
                      className="underline"
                    >
                      Print waybill
                    </a>
                    <a
                      href={`/admin/shipments/${s.id}/label?kind=sticker`}
                      target="_blank"
                      rel="noreferrer"
                      className="underline"
                    >
                      Print sticker
                    </a>
                  </>
                ) : null}
                {s.trackingUrl ? (
                  <a href={s.trackingUrl} target="_blank" rel="noreferrer" className="underline">
                    {s.trackingUrl.includes("/orders/") ? "Customer's order page" : "Tracking link"}
                  </a>
                ) : null}
                {((s.provider === "courier_guy" && s.trackingReference) ||
                  (s.provider === "pudo" && s.providerShipmentId)) &&
                !["delivered", "cancelled"].includes(s.status) ? (
                  <ActionForm
                    action={trackNowAction.bind(null, orderId, s.id)}
                    submitLabel="Check tracking"
                    variant="secondary"
                  />
                ) : null}
                {s.status === "booked" && !pendingBooking ? (
                  <ActionForm
                    action={cancelShipmentAction.bind(null, orderId, s.id)}
                    submitLabel="Cancel shipment"
                    variant="danger"
                    confirm={
                      s.provider === "courier_guy" && s.providerShipmentId
                        ? "Cancel this booking with The Courier Guy?"
                        : s.provider === "pudo" && s.providerShipmentId
                          ? "Cancel this booking with Pudo?"
                          : "Mark this shipment cancelled?"
                    }
                  />
                ) : null}
              </div>
              {evs.length ? (
                <ol className="space-y-1.5 border-l border-line pl-4">
                  {evs.map((e) => (
                    <li key={e.id}>
                      <span className="text-ink">{e.message || e.status}</span>
                      <span className="text-[12px] text-muted">
                        {" "}
                        · {formatDateTime(e.occurredAt)}
                        {e.location ? ` · ${e.location}` : ""}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
