import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Sidebar } from "@/admin/sidebar";
import { requireAdmin } from "@/server/auth/admin";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s | Admin" },
  robots: { index: false },
};
export const dynamic = "force-dynamic";

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin();
  return (
    <div className="flex min-h-dvh">
      <Sidebar email={admin.email} />
      <main className="min-w-0 flex-1 px-10 py-10">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
