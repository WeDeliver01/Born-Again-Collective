import type { Metadata } from "next";
import { getDb } from "@/db/client";
import { integrations } from "@/server/integrations/registry";
import { listIntegrationViews } from "@/server/integrations/service";
import { webhookUrl } from "@/server/payments/webhooks";
import { PageHeader } from "@/ui/surface";
import { IntegrationCard } from "./integration-card";

export const metadata: Metadata = { title: "Integrations" };

const categories = [
  { key: "payments", label: "Payments" },
  { key: "shipping", label: "Delivery" },
  { key: "email", label: "Email" },
  { key: "messaging", label: "Messaging" },
  { key: "reporting", label: "Reporting" },
] as const;

export default async function IntegrationsPage() {
  const db = getDb();
  const views = await listIntegrationViews(db);
  return (
    <>
      <PageHeader
        title="Integrations"
        description="API keys and passphrases are encrypted before they are stored and are never shown again after saving. Changing them asks you to confirm your password."
      />
      <div className="space-y-10">
        {categories.map((c) => (
          <section key={c.key}>
            <h2 className="mb-3 text-[13px] font-medium tracking-[0.08em] text-muted uppercase">{c.label}</h2>
            <div className="space-y-4">
              {integrations
                .filter((i) => i.category === c.key)
                .map((def) => {
                  const view = views.find((v) => v.key === def.key)!;
                  return (
                    <IntegrationCard
                      key={def.key}
                      def={def}
                      webhookUrl={
                        def.category === "payments" || def.key === "whatsapp"
                          ? webhookUrl(def.key)
                          : undefined
                      }
                      view={{
                        ...view,
                        updatedAt: view.updatedAt?.toISOString() ?? null,
                        lastSuccessAt: view.lastSuccessAt?.toISOString() ?? null,
                        lastErrorAt: view.lastErrorAt?.toISOString() ?? null,
                      }}
                    />
                  );
                })}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
