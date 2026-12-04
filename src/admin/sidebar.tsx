"use client";

import {
  Boxes,
  CreditCard,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  type LucideIcon,
  Mail,
  Menu,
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
  X,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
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
  // On phones the menu slides in over the page; on large screens it is always there.
  const [open, setOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: close the menu after each navigation.
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const current = navGroups
    .flatMap((g) => g.items)
    .find((i) => (i.href === "/admin" ? path === "/admin" : path.startsWith(i.href)));
  return (
    <>
      <div className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-paper/90 px-3 backdrop-blur-xl lg:hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-mist"
          aria-label="Open menu"
          aria-expanded={open}
          aria-controls="admin-menu"
        >
          <Menu size={20} strokeWidth={1.75} />
        </button>
        <p className="min-w-0 truncate text-[15px] font-medium">{current?.label ?? "Admin"}</p>
      </div>
      {open ? (
        <button
          type="button"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-ink/30 lg:hidden"
        />
      ) : null}
      <aside
        id="admin-menu"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex h-dvh w-72 max-w-[85vw] shrink-0 flex-col border-r border-line bg-mist transition-[transform,visibility] duration-200 lg:sticky lg:top-0 lg:z-auto lg:w-64 lg:translate-x-0 lg:bg-mist/60",
          open ? "translate-x-0 shadow-xl" : "-translate-x-full max-lg:invisible",
        )}
      >
        <div className="flex items-start justify-between px-6 pt-7 pb-6">
          <div>
            <p className="text-[12px] font-semibold tracking-[0.18em] uppercase">Born Again</p>
            <p className="text-[12px] font-semibold tracking-[0.18em] text-gold-deep uppercase">Collective</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="-mt-2 -mr-3 flex h-10 w-10 items-center justify-center rounded-full hover:bg-paper lg:hidden"
            aria-label="Close menu"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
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
    </>
  );
}
