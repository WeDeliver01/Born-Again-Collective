import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { listAddresses, MAX_ADDRESSES } from "@/server/customers/service";
import { requireCustomer } from "@/server/customers/session";
import { PROVINCES } from "@/server/settings/registry";
import { AddressForm, DeleteAddress } from "@/store/account/address-form";

export const metadata: Metadata = { title: "Addresses", robots: { index: false } };

export default async function Addresses() {
  const c = await requireCustomer("/account/addresses");
  const list = await listAddresses(getDb(), c.id);
  return (
    <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_420px]">
      <section>
        <h2 className="mb-5 text-[19px] font-medium">Saved addresses</h2>
        {list.length ? (
          <ul className="space-y-4">
            {list.map((a) => (
              <li key={a.id} className="rounded-[var(--radius-lg)] border border-line p-6">
                <details>
                  <summary className="flex cursor-pointer list-none flex-wrap items-start justify-between gap-4">
                    <div className="text-[15px] leading-relaxed">
                      <p className="font-medium">
                        {a.address.firstName} {a.address.lastName}
                        {a.isDefault ? (
                          <span className="ml-2 rounded-full bg-gold-tint px-2.5 py-0.5 text-[12px] font-normal text-gold-deep">
                            Default
                          </span>
                        ) : null}
                      </p>
                      <p className="text-ink-soft">
                        {[a.address.company, a.address.line1, a.address.line2, a.address.suburb]
                          .filter(Boolean)
                          .join(", ")}
                        <br />
                        {a.address.city}, {a.address.province} {a.address.postalCode}
                        <br />
                        {a.address.phone}
                      </p>
                    </div>
                    <span className="text-[14px] text-ink-soft underline">Edit</span>
                  </summary>
                  <div className="mt-6 border-t border-line pt-6">
                    <AddressForm
                      addressId={a.id}
                      address={a.address}
                      isDefault={a.isDefault}
                      provinces={PROVINCES}
                    />
                    <div className="mt-3">
                      <DeleteAddress addressId={a.id} />
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-ink-soft">
            No saved addresses yet. Addresses you use at checkout are saved here automatically.
          </p>
        )}
      </section>
      <section>
        <h2 className="mb-5 text-[19px] font-medium">Add an address</h2>
        {list.length >= MAX_ADDRESSES ? (
          <p className="text-[15px] text-ink-soft">
            You have {MAX_ADDRESSES} addresses saved. Remove one to add another.
          </p>
        ) : (
          <AddressForm
            addressId={null}
            address={{ firstName: c.firstName, lastName: c.lastName, phone: c.phone }}
            isDefault={list.length === 0}
            provinces={PROVINCES}
          />
        )}
      </section>
    </div>
  );
}
