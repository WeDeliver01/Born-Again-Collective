import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { PageSection } from "@/content/sections";
import { getDb } from "@/db/client";
import { requireAdmin } from "@/server/auth/admin";
import { getPage } from "@/server/content/pages";
import { Sections } from "@/store/sections/render";

export const metadata: Metadata = { title: "Preview", robots: { index: false, follow: false } };

/** The saved draft of a page, for admins only, with the store's header and footer around it. */
export default async function Preview({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const page = await getPage(getDb(), id);
  if (!page) notFound();
  return (
    <>
      <div className="sticky top-16 z-30 flex items-center justify-center gap-3 bg-gold-tint px-4 py-2 text-[13px] text-ink">
        Preview of the saved draft of <strong className="font-medium">{page.title}</strong>. Customers do not
        see this until it is published.
        <Link href={`/admin/design/pages/${page.id}`} className="font-medium underline">
          Back to editing
        </Link>
      </div>
      {page.draft.length ? (
        <Sections sections={page.draft as PageSection[]} />
      ) : (
        <p className="py-32 text-center text-muted">This page has no sections yet.</p>
      )}
    </>
  );
}
