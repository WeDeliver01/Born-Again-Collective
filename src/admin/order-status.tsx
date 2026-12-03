import { Badge } from "@/ui/surface";

const STATUS: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" | "gold" }> =
  {
    pending_payment: { label: "Awaiting payment", tone: "neutral" },
    awaiting_eft: { label: "Awaiting EFT", tone: "warning" },
    processing: { label: "To fulfil", tone: "gold" },
    ready_for_pickup: { label: "Ready to collect", tone: "gold" },
    shipped: { label: "Shipped", tone: "success" },
    delivered: { label: "Delivered", tone: "success" },
    collected: { label: "Collected", tone: "success" },
    cancelled: { label: "Cancelled", tone: "neutral" },
  };

const PAYMENT: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "danger" }> = {
  unpaid: { label: "Unpaid", tone: "neutral" },
  paid: { label: "Paid", tone: "success" },
  partially_refunded: { label: "Part refunded", tone: "warning" },
  refunded: { label: "Refunded", tone: "danger" },
};

export const ORDER_STATUS_LABELS = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label]));

export function OrderStatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function PaymentBadge({ status }: { status: string }) {
  const s = PAYMENT[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}
