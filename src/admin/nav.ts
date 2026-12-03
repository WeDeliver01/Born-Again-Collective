/** Admin navigation. `phase` marks areas that arrive in a later build phase (docs/ARCHITECTURE.md section 10). */
export interface NavItem {
  href: string;
  label: string;
  icon: string;
  phase?: number;
}

export const navGroups: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [{ href: "/admin", label: "Dashboard", icon: "LayoutDashboard" }],
  },
  {
    label: "Sales",
    items: [
      { href: "/admin/orders", label: "Orders", icon: "ShoppingBag", phase: 2 },
      { href: "/admin/quotes", label: "Bulk quotes", icon: "FileText", phase: 6 },
      { href: "/admin/transactions", label: "Transactions", icon: "CreditCard", phase: 3 },
      { href: "/admin/customers", label: "Customers", icon: "Users", phase: 5 },
    ],
  },
  {
    label: "Catalogue",
    items: [
      { href: "/admin/products", label: "Products", icon: "Shirt", phase: 1 },
      { href: "/admin/inventory", label: "Inventory", icon: "Boxes", phase: 1 },
      { href: "/admin/collections", label: "Collections", icon: "LayoutGrid", phase: 1 },
      { href: "/admin/promotions", label: "Promotions", icon: "Ticket", phase: 2 },
      { href: "/admin/reviews", label: "Reviews", icon: "Star", phase: 6 },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/admin/shipping", label: "Shipping", icon: "Truck", phase: 4 },
      { href: "/admin/design", label: "Design", icon: "Palette", phase: 7 },
      { href: "/admin/rules", label: "Business rules", icon: "SlidersHorizontal" },
      { href: "/admin/integrations", label: "Integrations", icon: "Plug" },
      { href: "/admin/notifications", label: "Notifications", icon: "Mail", phase: 6 },
      { href: "/admin/logs", label: "Logs", icon: "ScrollText" },
      { href: "/admin/settings", label: "Settings", icon: "Settings" },
    ],
  },
];
