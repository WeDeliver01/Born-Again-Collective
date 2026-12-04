import { and, asc, desc, eq, ilike, isNotNull, isNull, or, type SQL } from "drizzle-orm";
import { schema } from "@/db/client";

const T = schema.customers;

export type CustomerSearch = { q?: string; filter?: string; sort?: string; page?: string };

export const CUSTOMER_FILTERS = [
  { value: undefined, label: "All" },
  { value: "buyers", label: "Have bought" },
  { value: "accounts", label: "With an account" },
  { value: "whatsapp", label: "WhatsApp opted in" },
  { value: "erased", label: "Erased" },
] as const;

export const CUSTOMER_SORTS = {
  recent: { label: "Newest", order: [desc(T.createdAt)] },
  spent: { label: "Most spent", order: [desc(T.totalSpentCents), desc(T.createdAt)] },
  orders: { label: "Most orders", order: [desc(T.orderCount), desc(T.createdAt)] },
  last_order: { label: "Last ordered", order: [desc(T.lastOrderAt), desc(T.createdAt)] },
  name: { label: "Name", order: [asc(T.firstName), asc(T.lastName)] },
} as const;

/** Where clause and order for the admin customer list and its CSV export. */
export function customerQuery(sp: CustomerSearch) {
  const where: SQL[] = [];
  if (sp.filter === "erased") where.push(isNotNull(T.erasedAt));
  else {
    where.push(isNull(T.erasedAt));
    if (sp.filter === "accounts") where.push(isNotNull(T.userId));
    if (sp.filter === "whatsapp") where.push(eq(T.whatsappOptIn, true));
    if (sp.filter === "buyers") where.push(isNotNull(T.lastOrderAt));
  }
  const q = sp.q?.trim();
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    where.push(
      or(ilike(T.email, like), ilike(T.firstName, like), ilike(T.lastName, like), ilike(T.phone, like))!,
    );
  }
  const sort = CUSTOMER_SORTS[(sp.sort ?? "recent") as keyof typeof CUSTOMER_SORTS] ?? CUSTOMER_SORTS.recent;
  return { where: and(...where), orderBy: sort.order };
}
