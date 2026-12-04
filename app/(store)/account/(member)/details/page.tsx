import type { Metadata } from "next";
import { requireCustomer } from "@/server/customers/session";
import { DeleteAccountForm, ProfileForm } from "@/store/account/profile-forms";

export const metadata: Metadata = { title: "Your details", robots: { index: false } };

export default async function Details() {
  const c = await requireCustomer("/account/details");
  return (
    <div className="grid max-w-3xl gap-14">
      <section>
        <h2 className="mb-5 text-[19px] font-medium">Your details</h2>
        <ProfileForm
          firstName={c.firstName}
          lastName={c.lastName}
          phone={c.phone}
          whatsappOptIn={c.whatsappOptIn}
        />
        <p className="mt-4 text-[13px] text-muted">
          Your sign-in email is {c.email}. To use a different email, sign in with it: orders placed with each
          email stay with that email.
        </p>
      </section>
      <section className="border-t border-line pt-10">
        <h2 className="text-[19px] font-medium">Your data</h2>
        <p className="mt-2 text-[15px] text-ink-soft">
          Download a copy of everything we keep about you: your details, consents, addresses, orders and
          messages we sent.
        </p>
        <a
          href="/account/export"
          className="mt-5 inline-flex h-11 items-center rounded-full border border-line px-6 text-[14px] hover:border-ink"
        >
          Download my data
        </a>
      </section>
      <section className="border-t border-line pt-10">
        <h2 className="text-[19px] font-medium">Delete your account</h2>
        <p className="mt-2 text-[15px] text-ink-soft">
          We remove your name, contact details, addresses and wishlist, and close your sign-in. Order numbers
          and amounts stay in our accounting records without your details, as the law requires. This cannot be
          undone.
        </p>
        <DeleteAccountForm email={c.email} />
      </section>
    </div>
  );
}
