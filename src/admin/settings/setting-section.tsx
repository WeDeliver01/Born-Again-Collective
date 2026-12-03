import { getDb } from "@/db/client";
import { settingFields } from "@/server/settings/fields";
import { type SettingKey, settingDefinitions } from "@/server/settings/registry";
import { getSettingWithVersion } from "@/server/settings/service";
import { SettingForm } from "./setting-form";

export async function SettingSection({ settingKey }: { settingKey: SettingKey }) {
  const def = settingDefinitions[settingKey];
  const { value, version, updatedAt } = await getSettingWithVersion(getDb(), settingKey);
  return (
    <SettingForm
      settingKey={settingKey}
      label={def.label}
      description={def.description}
      fields={settingFields[settingKey]}
      value={value}
      version={version}
      updatedAt={updatedAt?.toISOString() ?? null}
    />
  );
}
