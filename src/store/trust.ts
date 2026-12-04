import {
  Cross,
  Gift,
  Heart,
  Lock,
  type LucideIcon,
  MessageCircle,
  RefreshCw,
  Star,
  Truck,
} from "lucide-react";
import type { TRUST_ICONS } from "@/content/sections";

/** Icons a trust point can use, chosen in Design. */
export const TRUST_ICON_COMPONENTS: Record<(typeof TRUST_ICONS)[number], LucideIcon> = {
  truck: Truck,
  lock: Lock,
  gift: Gift,
  heart: Heart,
  refresh: RefreshCw,
  cross: Cross,
  star: Star,
  message: MessageCircle,
};

export interface TrustPoint {
  icon: (typeof TRUST_ICONS)[number];
  title: string;
  text: string;
}
