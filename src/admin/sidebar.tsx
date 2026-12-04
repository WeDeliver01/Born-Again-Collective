"use client";

import {
  Boxes,
  CreditCard,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  type LucideIcon,
  Mail,
  Palette,
  Plug,
  ScrollText,
  Settings,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Ticket,
  Truck,
  Users,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { cn } from "@/ui/cn";
import { FastLink } from "@/ui/fast-link";
import { navGroups } from "./nav";

const icons: Record<string, LucideIcon> = {
  Boxes,
  CreditCard,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  Mail,
  Palette,
  Plug,
  ScrollText,
  Settings,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Ticket,
  Truck,
  Users,
};

export function Sidebar({ email }: { email: string }) {
  const path = usePathname();
  return (
    <aside className="sticky top-0 flex h-dvh w-64 shrink-0 flex-col border-r border-line bg-mist/60">
      <div className="px-6 pt-7 pb-6">
        <p className="text-[12px] font-semibold tracking-[0.18em] uppercase">Born Again</p>
        <p className="text-[12px] font-semibold tracking-[0.18em] text-gold-deep uppercase">Collective</p>
      </div>
      <nav className="flex-1 space-y-6 overflow-y-auto px-3 pb-6" aria-label="Admin">
        {navGroups.map((group) => (
          <div key={group.label}>
            <p className="px-3 pb-1.5 text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = icons[item.icon] ?? LayoutDashboard;
                const active = item.href === "/admin" ? path === "/admin" : path.startsWith(item.href);
                if (item.phase) {
                  return (
                    <li key={item.href}>
                      <span
                        className="flex items-center gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-[14px] text-muted/60"
                        title={`Arrives in build phase ${item.phase}`}
                      >
                        <Icon size={16} strokeWidth={1.75} aria-hidden />
                        <span className="flex-1">{item.label}</span>
                        <span className="text-[10px] tracking-wide">P{item.phase}</span>
                      </span>
                    </li>
                  );
                }
                return (
                  <li key={item.href}>
                    <FastLink
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center gap-3 rounded-[var(--radius-sm)] px-3 py-2 text-[14px] transition",
                        active
                          ? "bg-paper font-medium text-ink shadow-[var(--shadow-soft)]"
                          : "text-ink-soft hover:bg-paper/70",
                      )}
                    >
                      <Icon
                        size={16}
                        strokeWidth={1.75}
                        className={active ? "text-gold-deep" : undefined}
                        aria-hidden
                      />
                      {item.label}
                    </FastLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-line px-6 py-4">
        <p className="truncate text-[13px] text-ink-soft">{email}</p>
        <form action="/admin/logout" method="post">
          <button type="submit" className="mt-1 text-[13px] text-muted hover:text-ink">
            Sign out
          </button>
        </form>
      </div>
    </aside>
  );
}
