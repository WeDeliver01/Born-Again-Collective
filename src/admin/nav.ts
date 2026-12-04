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
      { href: "/admin/orders", label: "Orders", icon: "ShoppingBag" },
      { href: "/admin/abandoned", label: "Abandoned bags", icon: "ShoppingCart" },
      { href: "/admin/quotes", label: "Bulk quotes", icon: "FileText" },
      { href: "/admin/transactions", label: "Transactions", icon: "CreditCard" },
      { href: "/admin/customers", label: "Customers", icon: "Users" },
    ],
  },
  {
    label: "Catalogue",
    items: [
      { href: "/admin/products", label: "Products", icon: "Shirt" },
      { href: "/admin/inventory", label: "Inventory", icon: "Boxes" },
      { href: "/admin/collections", label: "Collections", icon: "LayoutGrid" },
      { href: "/admin/promotions", label: "Promotions", icon: "Ticket" },
      { href: "/admin/reviews", label: "Reviews", icon: "Star" },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/admin/shipping", label: "Shipping", icon: "Truck" },
      { href: "/admin/design", label: "Design", icon: "Palette" },
      { href: "/admin/rules", label: "Business rules", icon: "SlidersHorizontal" },
      { href: "/admin/integrations", label: "Integrations", icon: "Plug" },
      { href: "/admin/notifications", label: "Notifications", icon: "Mail" },
      { href: "/admin/logs", label: "Logs", icon: "ScrollText" },
      { href: "/admin/settings", label: "Settings", icon: "Settings" },
    ],
  },
];
