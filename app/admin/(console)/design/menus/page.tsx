import type { Metadata } from "next";
import { ActionForm } from "@/admin/action-form";
import { DesignTabs } from "@/admin/design-tabs";
import { getDb } from "@/db/client";
import { MENU_KEYS } from "@/db/schema/content";
import { listCollections } from "@/server/catalog/queries";
import { getMenus, MENU_LABELS } from "@/server/content/site";
import { defaultMenus } from "@/store/chrome";
import { Badge, Card, CardHeader, PageHeader } from "@/ui/surface";
import { resetMenuAction, saveMenuAction } from "../actions";
import { MenuRows } from "./menu-editor";

export const metadata: Metadata = { title: "Menus" };

export default async function MenusPage() {
  const db = getDb();
  const [menus, collections] = await Promise.all([getMenus(db), listCollections(db)]);
  const builtIn = defaultMenus(collections);
  return (
    <>
      <PageHeader
        title="Design"
        description="Choose the links in your header and footer. Until you save a menu, it follows your collections automatically."
      />
      <DesignTabs active="Menus" />
      <div className="space-y-6">
        {MENU_KEYS.map((key) => {
          const saved = menus[key];
          return (
            <Card key={key}>
              <CardHeader
                title={MENU_LABELS[key].title}
                description={MENU_LABELS[key].help}
                action={saved ? <Badge tone="gold">Customised</Badge> : <Badge>Automatic</Badge>}
              />
              <ActionForm
                action={saveMenuAction.bind(null, key)}
                submitLabel="Save menu"
                className="px-6 py-5"
              >
                <MenuRows key={saved ? "custom" : "automatic"} initial={saved ?? builtIn[key]} />
              </ActionForm>
              {saved ? (
                <div className="border-t border-line px-6 py-4">
                  <ActionForm
                    action={resetMenuAction.bind(null, key)}
                    submitLabel="Use automatic links"
                    variant="secondary"
                    confirm="Go back to the automatic links?"
                  />
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </>
  );
}
