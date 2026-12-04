import Link from "next/link";
import { cn } from "@/ui/cn";

const TABS = [
  { href: "/admin/design", label: "Pages" },
  { href: "/admin/design/theme", label: "Theme" },
  { href: "/admin/design/menus", label: "Menus" },
  { href: "/admin/design/announcements", label: "Announcements" },
  { href: "/admin/design/faqs", label: "FAQs" },
] as const;

export function DesignTabs({ active }: { active: (typeof TABS)[number]["label"] }) {
  return (
    <nav aria-label="Design" className="mb-8 flex flex-wrap gap-1 border-b border-line">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.label === active ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3.5 py-2.5 text-[14px] transition",
            t.label === active
              ? "border-ink font-medium text-ink"
              : "border-transparent text-muted hover:text-ink",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
