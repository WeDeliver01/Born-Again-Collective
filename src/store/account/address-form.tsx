"use client";

import type { Address } from "@/db/schema/commerce";
import { deleteAddressAction, saveAddressAction } from "../account-actions";
import { StoreField, StoreForm, StoreSelect } from "./forms";

export function AddressForm({
  addressId,
  address,
  isDefault,
  provinces,
}: {
  addressId: string | null;
  address: Partial<Address>;
  isDefault: boolean;
  provinces: readonly string[];
}) {
  return (
    <StoreForm
      action={saveAddressAction.bind(null, addressId)}
      submitLabel={addressId ? "Save address" : "Add address"}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StoreField
          label="First name"
          name="firstName"
          autoComplete="given-name"
          defaultValue={address.firstName}
        />
        <StoreField
          label="Last name"
          name="lastName"
          autoComplete="family-name"
          defaultValue={address.lastName}
        />
      </div>
      <StoreField
        label="Mobile number"
        name="phone"
        type="tel"
        autoComplete="tel"
        defaultValue={address.phone}
      />
      <StoreField
        label="Company (optional)"
        name="company"
        autoComplete="organization"
        defaultValue={address.company}
      />
      <StoreField
        label="Street address"
        name="line1"
        autoComplete="address-line1"
        defaultValue={address.line1}
      />
      <StoreField
        label="Apartment, complex, unit (optional)"
        name="line2"
        autoComplete="address-line2"
        defaultValue={address.line2}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StoreField label="Suburb" name="suburb" defaultValue={address.suburb} />
        <StoreField label="City" name="city" autoComplete="address-level2" defaultValue={address.city} />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StoreSelect label="Province" name="province" options={provinces} defaultValue={address.province} />
        <StoreField
          label="Postal code"
          name="postalCode"
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={4}
          defaultValue={address.postalCode}
        />
      </div>
      <label className="flex items-center gap-3 text-[14px] text-ink-soft">
        <input type="checkbox" name="isDefault" defaultChecked={isDefault} className="accent-ink" />
        Use this address by default at checkout
      </label>
    </StoreForm>
  );
}

export function DeleteAddress({ addressId }: { addressId: string }) {
  return (
    <StoreForm
      action={deleteAddressAction.bind(null, addressId)}
      submitLabel="Remove this address"
      variant="link"
      confirm="Remove this address?"
    />
  );
}
