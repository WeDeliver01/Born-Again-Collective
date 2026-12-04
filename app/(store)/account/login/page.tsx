import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { getCustomer, getSignedInUser, safeNext } from "@/server/customers/session";
import { getSetting } from "@/server/settings/service";
import { SignInForm } from "@/store/account/sign-in-form";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

const ERRORS: Record<string, string> = {
  link: "That sign-in link has expired or was already used. Request a new one below.",
  cancelled: "Sign-in was cancelled.",
  server: "Something went wrong on our side. Please try again.",
};

type Props = { searchParams: Promise<{ next?: string; error?: string }> };

export default async function SignInPage({ searchParams }: Props) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getCustomer()) redirect(next);
  if (await getSignedInUser()) redirect(`/auth/finish?next=${encodeURIComponent(next)}`);
  const accounts = await getSetting(getDb(), "accounts.signin");
  return (
    <div className="mx-auto max-w-md px-5 pt-16 pb-8 sm:px-8">
      <h1 className="font-display text-4xl font-medium sm:text-5xl">Sign in</h1>
      <p className="mt-3 text-[15px] text-ink-soft">
        See your orders, keep your addresses and save pieces for later. No password needed. Orders you placed
        as a guest with the same email appear in your account.
      </p>
      <SignInForm
        next={next}
        google={accounts.googleEnabled}
        error={sp.error ? ERRORS[sp.error] : undefined}
      />
    </div>
  );
}
