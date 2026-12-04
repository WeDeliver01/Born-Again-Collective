import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { DesignTabs } from "@/admin/design-tabs";
import { SettingSection } from "@/admin/settings/setting-section";
import { getDb } from "@/db/client";
import { getSetting } from "@/server/settings/service";
import { getStoreChrome, themeCss } from "@/store/chrome";
import { buttonClass } from "@/ui/button";
import { Field, Input } from "@/ui/form";
import { mediaSrc } from "@/ui/media";
import { Card, CardHeader, PageHeader } from "@/ui/surface";
import { saveBrandAction } from "../actions";

export const metadata: Metadata = { title: "Theme" };

export default async function ThemePage() {
  const [{ theme, logo, favicon, profile }, brand] = await Promise.all([
    getStoreChrome(),
    getSetting(getDb(), "design.brand"),
  ]);
  // The preview uses the saved theme, scoped to this card so the admin keeps its own look.
  const scoped = themeCss(theme).replace(":root", "#theme-preview");
  return (
    <>
      <PageHeader
        title="Design"
        description="Your colours, shapes, logo and browser icon. Changes apply to the storefront as soon as you save."
      />
      <DesignTabs active="Theme" />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-6">
          <SettingSection settingKey="design.theme" />
          <Card>
            <CardHeader
              title="Logo and browser icon"
              description="PNG with a transparent background works best for the logo. The icon should be square."
            />
            <ActionForm action={saveBrandAction} className="space-y-5 px-6 py-5">
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                <Field label="Logo" htmlFor="logo" help="Shown instead of the store name in the header.">
                  <div className="space-y-2">
                    {logo ? (
                      // biome-ignore lint/performance/noImgElement: admin preview
                      <img
                        src={mediaSrc(logo, 640)}
                        alt="Current logo"
                        className="h-10 w-auto rounded bg-mist p-1"
                      />
                    ) : null}
                    <input
                      id="logo"
                      name="logo"
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      className="text-sm"
                    />
                    {logo ? (
                      <label className="flex items-center gap-2 text-[13px] text-muted">
                        <input type="checkbox" name="removeLogo" /> Remove and show the store name
                      </label>
                    ) : null}
                  </div>
                </Field>
                <Field label="Browser icon" htmlFor="favicon" help="At least 64 by 64 pixels.">
                  <div className="space-y-2">
                    {favicon ? (
                      // biome-ignore lint/performance/noImgElement: admin preview
                      <img
                        src={mediaSrc(favicon, 320)}
                        alt="Current icon"
                        className="h-10 w-10 rounded bg-mist p-1"
                      />
                    ) : null}
                    <input
                      id="favicon"
                      name="favicon"
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      className="text-sm"
                    />
                    {favicon ? (
                      <label className="flex items-center gap-2 text-[13px] text-muted">
                        <input type="checkbox" name="removeFavicon" /> Remove
                      </label>
                    ) : null}
                  </div>
                </Field>
              </div>
              <Field label="Logo height" htmlFor="logoHeight" help="In pixels, between 16 and 64.">
                <Input
                  id="logoHeight"
                  name="logoHeight"
                  type="number"
                  min={16}
                  max={64}
                  defaultValue={brand.logoHeight}
                  className="w-32"
                />
              </Field>
            </ActionForm>
          </Card>
        </div>
        <Card className="h-fit xl:sticky xl:top-6">
          <CardHeader title="Preview" description="The saved theme. Save to update it." />
          <style>{scoped}</style>
          <div id="theme-preview" className="space-y-6 px-6 py-6">
            <div className="flex items-center justify-between border-b border-line pb-4">
              {logo ? (
                // biome-ignore lint/performance/noImgElement: admin preview
                <img src={mediaSrc(logo, 640)} alt="" style={{ height: brand.logoHeight, width: "auto" }} />
              ) : (
                <span className="text-[13px] font-semibold tracking-[0.18em] uppercase">{profile.name}</span>
              )}
              <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold px-1 text-[11px] font-semibold text-ink">
                2
              </span>
            </div>
            <p className="text-[12px] font-medium tracking-[0.24em] text-gold-deep uppercase">
              New collection
            </p>
            <p className="font-display text-4xl leading-tight font-medium text-ink">
              Made new. <span className="italic">Worn with purpose.</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <span className={buttonClass("primary")}>Shop now</span>
              <span className={buttonClass("secondary")}>Learn more</span>
              <span className={buttonClass("gold")}>Personalise</span>
            </div>
            <div className="rounded-[var(--radius-lg)] bg-ink p-5 text-paper">
              <p className="text-[12px] tracking-[0.2em] text-gold uppercase">2 Corinthians 5:17</p>
              <p className="mt-2 font-display text-xl italic">The old has gone, the new is here.</p>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
