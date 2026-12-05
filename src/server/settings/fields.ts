import { PROVINCES, type SettingKey } from "./registry";

/**
 * How each setting is edited in the admin. Kept next to the registry so a new rule needs both a
 * schema and a form, and the form builder stays a small, predictable thing rather than a
 * general Zod-to-UI generator.
 */
export type SettingField =
  | {
      path: string;
      label: string;
      type: "text" | "email" | "tel" | "textarea";
      help?: string;
      maxLength?: number;
    }
  | { path: string; label: string; type: "integer"; help?: string; suffix?: string; min?: number }
  | { path: string; label: string; type: "number"; help?: string; suffix?: string }
  | { path: string; label: string; type: "money"; help?: string; optional?: boolean }
  | { path: string; label: string; type: "boolean"; help?: string }
  | {
      path: string;
      label: string;
      type: "select";
      options: readonly string[];
      /** Display names for options, when the stored value is not readable on its own. */
      optionLabels?: Record<string, string>;
      help?: string;
      allowEmpty?: boolean;
    }
  | {
      path: string;
      label: string;
      type: "multiselect";
      options: readonly { value: string; label: string }[];
      help?: string;
    }
  | { path: string; label: string; type: "integerList"; help?: string; suffix?: string };

export const settingFields: Record<SettingKey, SettingField[]> = {
  "store.profile": [
    { path: "name", label: "Store name", type: "text", maxLength: 80 },
    { path: "tagline", label: "Tagline", type: "text", maxLength: 140 },
    { path: "supportEmail", label: "Support email", type: "email" },
    { path: "supportPhone", label: "Support phone", type: "tel" },
    {
      path: "whatsappNumber",
      label: "WhatsApp number",
      type: "tel",
      help: "International format, for example +27821234567.",
    },
    { path: "addressLine1", label: "Address line 1", type: "text" },
    { path: "addressLine2", label: "Address line 2", type: "text" },
    { path: "city", label: "City", type: "text" },
    { path: "province", label: "Province", type: "select", options: PROVINCES, allowEmpty: true },
    { path: "postalCode", label: "Postal code", type: "text" },
  ],
  "store.eft_bank_details": [
    { path: "accountHolder", label: "Account holder", type: "text" },
    { path: "bank", label: "Bank", type: "text" },
    { path: "accountNumber", label: "Account number", type: "text" },
    { path: "branchCode", label: "Branch code", type: "text" },
    { path: "accountType", label: "Account type", type: "text" },
  ],
  "orders.payment_window": [
    {
      path: "cardMinutes",
      label: "Card payments (Yoco, BobPay)",
      type: "integer",
      suffix: "minutes",
      min: 5,
    },
    { path: "eftHours", label: "Manual EFT", type: "integer", suffix: "hours", min: 1 },
  ],
  "orders.numbering": [{ path: "prefix", label: "Prefix", type: "text", maxLength: 6 }],
  "orders.limits": [
    { path: "minimumOrderCents", label: "Minimum order value", type: "money", help: "R0 means no minimum." },
    { path: "maxQuantityPerLine", label: "Most of one item per order", type: "integer", min: 1 },
  ],
  "inventory.defaults": [
    { path: "lowStockThreshold", label: "Low-stock threshold", type: "integer", suffix: "units", min: 0 },
  ],
  "shipping.free_threshold": [
    { path: "enabled", label: "Offer free shipping", type: "boolean" },
    { path: "thresholdCents", label: "When subtotal reaches", type: "money" },
    {
      path: "methods",
      label: "Applies to",
      type: "multiselect",
      options: [
        { value: "courier_guy", label: "The Courier Guy" },
        { value: "pudo", label: "Pudo (locker and door)" },
      ],
    },
  ],
  "shipping.fallback_rates": [
    { path: "courierGuyDefaultCents", label: "The Courier Guy (default)", type: "money" },
    ...PROVINCES.map((p) => ({
      path: `courierGuyByProvince.${p}`,
      label: `The Courier Guy to ${p}`,
      type: "money" as const,
      optional: true,
      help: "Leave blank to use the default.",
    })),
    { path: "pudoCents", label: "Pudo locker", type: "money" },
  ],
  "shipping.pickup": [
    { path: "enabled", label: "Offer studio pickup", type: "boolean" },
    { path: "address", label: "Pickup address", type: "textarea" },
    { path: "hours", label: "Collection hours", type: "textarea" },
  ],
  "shipping.pudo": [
    { path: "enabled", label: "Offer Pudo", type: "boolean" },
    {
      path: "doorDelivery",
      label: "Also offer Pudo to the customer's door",
      type: "boolean",
      help: "Priced live to the address the customer types. Needs Pudo switched on in Integrations.",
    },
    {
      path: "finderUrl",
      label: "Locker finder link",
      type: "text",
      help: "Shown at checkout when Pudo is not switched on in Integrations, so customers can look up their nearest locker.",
    },
    {
      path: "origin",
      label: "How parcels reach Pudo",
      type: "select",
      options: ["collect", "dropoff"],
      optionLabels: {
        collect: "A courier collects from the store address",
        dropoff: "I drop parcels at a locker (usually cheaper)",
      },
    },
    {
      path: "originLockerId",
      label: "Drop-off locker code",
      type: "text",
      maxLength: 20,
      help: "Only for drop-off, for example CG54. Pudo gives you a PIN for each parcel when it is booked.",
    },
    {
      path: "markupPercent",
      label: "Markup on Pudo's price",
      type: "integer",
      suffix: "%",
      min: 0,
      help: "Added to Pudo's live price (which includes VAT) before the customer sees it. 0 charges Pudo's price as is.",
    },
    {
      path: "markupFlatCents",
      label: "Fixed amount added per order",
      type: "money",
      help: "Added after the percentage, for example R10 for packaging and handling.",
    },
    {
      path: "roundUpToCents",
      label: "Round the price up to the nearest",
      type: "money",
      help: "For tidy prices. R5 turns R83.12 into R85. Leave at R0 to show the exact price.",
    },
  ],
  "quotes.terms": [
    { path: "validityDays", label: "Quote valid for (days)", type: "integer" },
    {
      path: "minimumQuantity",
      label: "Suggested minimum pieces",
      type: "integer",
      help: "Shown on the Group orders page. Smaller requests are still accepted.",
    },
    { path: "responseDays", label: "We reply within (working days)", type: "integer" },
  ],
  "reviews.moderation": [
    { path: "autoApprove", label: "Publish verified reviews without approval", type: "boolean" },
    {
      path: "minRatingToAutoApprove",
      label: "Only publish straight away from this many stars",
      type: "integer",
      help: "Lower ratings wait for you, so you can reply first.",
    },
  ],
  "accounts.signin": [{ path: "googleEnabled", label: "Show Sign in with Google", type: "boolean" }],
  "shipping.booking": [
    {
      path: "defaultServiceCode",
      label: "Default service level",
      type: "text",
      maxLength: 20,
      help: "ShipLogic service level code used when the checkout price was a flat rate, for example ECO or ONX.",
    },
    {
      path: "collectionInstructions",
      label: "Collection instructions for the driver",
      type: "textarea",
      maxLength: 240,
    },
    {
      path: "trackingUrlTemplate",
      label: "Public tracking page (optional)",
      type: "text",
      help: "A link with {ref} where the tracking number goes. Leave blank to send customers to their order page, which shows tracking.",
    },
    { path: "trackEveryMinutes", label: "Check tracking every", type: "integer", suffix: "minutes", min: 30 },
  ],
  "gifting.message": [
    { path: "maxLength", label: "Message length", type: "integer", suffix: "characters", min: 20 },
  ],
  "returns.policy": [
    { path: "windowDays", label: "Returns window", type: "integer", suffix: "days", min: 0 },
  ],
  "recovery.abandoned_cart": [
    { path: "enabled", label: "Send reminders", type: "boolean" },
    {
      path: "emailDelaysMinutes",
      label: "Email reminders after",
      type: "integerList",
      suffix: "minutes",
      help: "Up to three, comma separated. 60, 1440 means after 1 hour and after 24 hours.",
    },
    { path: "whatsappEnabled", label: "Send a WhatsApp reminder", type: "boolean" },
    {
      path: "whatsappDelayMinutes",
      label: "WhatsApp reminder after",
      type: "integer",
      suffix: "minutes",
      min: 15,
    },
  ],
  "reviews.request": [
    { path: "enabled", label: "Ask for reviews", type: "boolean" },
    { path: "delayDays", label: "Days after delivery", type: "integer", suffix: "days", min: 1 },
  ],
  "tax.vat": [
    { path: "enabled", label: "VAT registered", type: "boolean" },
    { path: "ratePercent", label: "VAT rate", type: "number", suffix: "%" },
    { path: "vatNumber", label: "VAT number", type: "text" },
  ],
  "logs.retention": [
    { path: "auditDays", label: "Audit log", type: "integer", suffix: "days", min: 365 },
    { path: "apiCallDays", label: "Provider API calls", type: "integer", suffix: "days", min: 7 },
    { path: "webhookDays", label: "Webhooks", type: "integer", suffix: "days", min: 30 },
    { path: "notificationDays", label: "Emails and WhatsApp", type: "integer", suffix: "days", min: 30 },
    { path: "completedJobDays", label: "Completed jobs", type: "integer", suffix: "days", min: 1 },
  ],
  "design.theme": [
    {
      path: "gold",
      label: "Accent colour",
      type: "text",
      help: "Fills, rules and icons. Default #B8975A.",
      maxLength: 7,
    },
    {
      path: "goldDeep",
      label: "Accent text colour",
      type: "text",
      help: "A darker accent for text on white. Default #8C6D32.",
      maxLength: 7,
    },
    { path: "ink", label: "Text and button colour", type: "text", help: "Default #111111.", maxLength: 7 },
    {
      path: "corners",
      label: "Corners",
      type: "select",
      options: ["sharp", "soft", "round"],
      optionLabels: { sharp: "Sharp", soft: "Soft (default)", round: "Round" },
    },
    {
      path: "buttons",
      label: "Button shape",
      type: "select",
      options: ["pill", "rounded", "square"],
      optionLabels: { pill: "Pill (default)", rounded: "Rounded", square: "Square" },
    },
    {
      path: "headingFont",
      label: "Headings",
      type: "select",
      options: ["serif", "sans"],
      optionLabels: { serif: "Serif, Cormorant Garamond (default)", sans: "Sans serif, Inter" },
    },
  ],
  "design.brand": [
    { path: "logoMediaId", label: "Logo", type: "text" },
    { path: "logoHeight", label: "Logo height", type: "integer", suffix: "px", min: 16 },
    { path: "faviconMediaId", label: "Browser icon", type: "text" },
  ],
};

/** Read one value at a dotted path. */
export function getPath(obj: unknown, path: string): unknown {
  return path
    .split(".")
    .reduce<unknown>(
      (o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined),
      obj,
    );
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split(".");
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    cur[k] = (cur[k] as Record<string, unknown>) ?? {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]!] = value;
}

/** Rands as typed ("R 1 250,50", "1250.5") to cents. Returns NaN when unreadable. */
export function randsToCents(input: string): number {
  const cleaned = input.replace(/[R\s]/gi, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return Number.NaN;
  const [whole, frac = ""] = cleaned.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

export function centsToRands(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Turn submitted form fields into the value object for a setting. Types are coerced here;
 * validation (ranges, formats) is left to the setting's schema so there is one source of truth.
 */
export function formToSettingValue(
  fields: SettingField[],
  form: FormData,
  prefix = "",
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const name = prefix + f.path;
    const raw = String(form.get(name) ?? "").trim();
    switch (f.type) {
      case "boolean":
        setPath(out, f.path, form.get(name) === "on");
        break;
      case "integer":
      case "number":
        setPath(out, f.path, raw === "" ? Number.NaN : Number(raw));
        break;
      case "money":
        if (raw === "" && f.optional) break;
        setPath(out, f.path, randsToCents(raw));
        break;
      case "multiselect":
        setPath(out, f.path, form.getAll(name).map(String));
        break;
      case "integerList":
        setPath(out, f.path, raw === "" ? [] : raw.split(",").map((s) => Number(s.trim())));
        break;
      default:
        setPath(out, f.path, raw);
    }
  }
  return out;
}
