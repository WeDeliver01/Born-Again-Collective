"use client";

import { deleteAccountAction, saveProfileAction } from "../account-actions";
import { StoreField, StoreForm } from "./forms";

export function ProfileForm(p: {
  firstName: string;
  lastName: string;
  phone: string;
  whatsappOptIn: boolean;
}) {
  return (
    <StoreForm action={saveProfileAction} submitLabel="Save details">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StoreField
          label="First name"
          name="firstName"
          autoComplete="given-name"
          defaultValue={p.firstName}
        />
        <StoreField label="Last name" name="lastName" autoComplete="family-name" defaultValue={p.lastName} />
      </div>
      <StoreField
        label="Mobile number"
        name="phone"
        type="tel"
        autoComplete="tel"
        placeholder="082 123 4567"
        defaultValue={p.phone}
      />
      <label className="flex items-start gap-3 text-[14px] text-ink-soft">
        <input
          type="checkbox"
          name="whatsappOptIn"
          defaultChecked={p.whatsappOptIn}
          className="mt-1 accent-ink"
        />
        Send me order updates and reminders on WhatsApp. You can stop them at any time.
      </label>
    </StoreForm>
  );
}

export function DeleteAccountForm({ email }: { email: string }) {
  return (
    <StoreForm
      action={deleteAccountAction}
      submitLabel="Delete my account"
      variant="danger"
      className="mt-5 max-w-md"
      confirm="Delete your account? This cannot be undone."
    >
      <StoreField label={`Type ${email} to confirm`} name="confirm" autoComplete="off" />
    </StoreForm>
  );
}
