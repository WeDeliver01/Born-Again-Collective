import type { Metadata } from "next";
import { SettingSection } from "@/admin/settings/setting-section";
import { requireAdmin } from "@/server/auth/admin";
import { Card, CardHeader, PageHeader } from "@/ui/surface";
import { TwoFactor } from "./two-factor";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const admin = await requireAdmin();
  return (
    <>
      <PageHeader title="Settings" description="Store details, payment details and your account security." />
      <div className="space-y-4">
        <SettingSection settingKey="store.profile" />
        <SettingSection settingKey="store.eft_bank_details" />
        <Card>
          <CardHeader
            title="Two-factor authentication"
            description="Adds a code from an authenticator app (Google Authenticator, 1Password, Authy) to every admin sign-in. Strongly recommended: this account controls your payment keys."
          />
          <div className="px-6 py-6">
            <TwoFactor enabled={admin.hasMfa} />
          </div>
        </Card>
      </div>
    </>
  );
}
