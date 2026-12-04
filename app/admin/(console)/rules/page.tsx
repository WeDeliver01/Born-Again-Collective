import type { Metadata } from "next";
import { SettingSection } from "@/admin/settings/setting-section";
import { SETTING_KEYS, type SettingKey, settingDefinitions } from "@/server/settings/registry";
import { PageHeader } from "@/ui/surface";

export const metadata: Metadata = { title: "Business rules" };

/** Store profile and bank details live under Settings and design under Design; the rest are business rules. */
const STORE_SETTINGS = new Set<SettingKey>(["store.profile", "store.eft_bank_details"]);

export default function RulesPage() {
  const keys = SETTING_KEYS.filter((k) => !STORE_SETTINGS.has(k) && settingDefinitions[k].group !== "Design");
  const groups = [...new Set(keys.map((k) => settingDefinitions[k].group))];
  return (
    <>
      <PageHeader
        title="Business rules"
        description="How the store behaves. Every change is versioned and recorded in the audit log."
      />
      <div className="space-y-10">
        {groups.map((g) => (
          <section key={g} id={g} className="scroll-mt-6">
            <h2 className="mb-3 text-[13px] font-medium tracking-[0.08em] text-muted uppercase">{g}</h2>
            <div className="space-y-4">
              {keys
                .filter((k) => settingDefinitions[k].group === g)
                .map((k) => (
                  <SettingSection key={k} settingKey={k} />
                ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
