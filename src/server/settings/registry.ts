import { z } from "zod";
import { contrastRatio, HEX } from "@/ui/contrast";

/**
 * Every business rule and store setting, in one place. Each entry has a Zod schema, a default and
 * an explanation shown in the admin. Adding a rule means adding it here; the admin form, the
 * validation and the default all follow from this definition.
 */

const cents = z.number().int().min(0);
const hex = z
  .string()
  .regex(HEX, "Use a hex colour such as #B8975A")
  .transform((v) => v.toLowerCase());
const province = z.enum([
  "Eastern Cape",
  "Free State",
  "Gauteng",
  "KwaZulu-Natal",
  "Limpopo",
  "Mpumalanga",
  "North West",
  "Northern Cape",
  "Western Cape",
]);
export const PROVINCES = province.options;

export const settingDefinitions = {
  "store.profile": {
    group: "Store",
    label: "Store profile",
    description: "Name, contact details and address shown on the site, invoices and emails.",
    schema: z.object({
      name: z.string().min(1).max(80),
      tagline: z.string().max(140),
      supportEmail: z.union([z.email(), z.literal("")]),
      supportPhone: z.string().max(30),
      whatsappNumber: z.string().max(30),
      addressLine1: z.string().max(120),
      addressLine2: z.string().max(120),
      city: z.string().max(80),
      province: z.union([province, z.literal("")]),
      postalCode: z.string().max(10),
    }),
    default: {
      name: "Born Again Collective",
      tagline: "",
      supportEmail: "",
      supportPhone: "",
      whatsappNumber: "",
      addressLine1: "",
      addressLine2: "",
      city: "",
      province: "" as const,
      postalCode: "",
    },
  },
  "store.eft_bank_details": {
    group: "Payments",
    label: "EFT bank details",
    description: "Shown to customers who choose manual EFT, with their order number as the reference.",
    /** Changing where customers send money asks for the password again. */
    sensitive: true,
    schema: z.object({
      accountHolder: z.string().max(120),
      bank: z.string().max(80),
      accountNumber: z.string().max(30),
      branchCode: z.string().max(12),
      accountType: z.string().max(40),
    }),
    default: { accountHolder: "", bank: "", accountNumber: "", branchCode: "", accountType: "" },
  },
  "orders.payment_window": {
    group: "Orders",
    label: "Unpaid order windows",
    description:
      "How long an unpaid order holds its stock before it is cancelled. Card payments are usually confirmed within minutes; EFT takes longer to clear.",
    schema: z.object({
      cardMinutes: z
        .number()
        .int()
        .min(5)
        .max(24 * 60),
      eftHours: z
        .number()
        .int()
        .min(1)
        .max(14 * 24),
    }),
    default: { cardMinutes: 30, eftHours: 48 },
  },
  "orders.numbering": {
    group: "Orders",
    label: "Order numbers",
    description: "Prefix for order numbers, for example ORD-261203-0001.",
    schema: z.object({ prefix: z.string().regex(/^[A-Z]{2,6}$/, "2 to 6 capital letters") }),
    default: { prefix: "ORD" },
  },
  "orders.limits": {
    group: "Orders",
    label: "Order limits",
    description: "Minimum order value (0 for none) and the most of one item a single order may contain.",
    schema: z.object({ minimumOrderCents: cents, maxQuantityPerLine: z.number().int().min(1).max(10_000) }),
    default: { minimumOrderCents: 0, maxQuantityPerLine: 100 },
  },
  "inventory.defaults": {
    group: "Inventory",
    label: "Stock alerts",
    description: "Default low-stock threshold for new variants. Each variant can override it.",
    schema: z.object({ lowStockThreshold: z.number().int().min(0).max(10_000) }),
    default: { lowStockThreshold: 5 },
  },
  "shipping.free_threshold": {
    group: "Shipping",
    label: "Free-shipping threshold",
    description: "Free delivery when the order subtotal after discounts reaches this amount.",
    schema: z.object({
      enabled: z.boolean(),
      thresholdCents: cents,
      // Saved before Pudo delivered to the door, "courier_guy" meant door delivery.
      methods: z.preprocess(
        (v) =>
          Array.isArray(v)
            ? [...new Set(v.map((m) => (m === "courier_guy" ? "pudo_door" : m)))].filter(
                (m) => m === "pudo" || m === "pudo_door",
              )
            : v,
        z.array(z.enum(["pudo", "pudo_door"])).min(1),
      ),
    }),
    default: { enabled: false, thresholdCents: 100_000, methods: ["pudo", "pudo_door"] },
  },
  "shipping.fallback_rates": {
    group: "Shipping",
    label: "Pudo flat rates",
    description:
      "Flat Pudo prices used at checkout when Pudo's live prices do not answer in time, so a sale is never lost. Without Pudo in Integrations these are the prices.",
    // Saved before Pudo delivered to the door, the door rates were The Courier Guy's.
    schema: z.preprocess(
      (v) => {
        if (!v || typeof v !== "object") return v;
        const { courierGuyDefaultCents, courierGuyByProvince, ...rest } = v as Record<string, unknown>;
        return {
          ...(courierGuyDefaultCents !== undefined ? { doorDefaultCents: courierGuyDefaultCents } : {}),
          ...(courierGuyByProvince !== undefined ? { doorByProvince: courierGuyByProvince } : {}),
          ...rest,
        };
      },
      z.object({
        doorDefaultCents: cents,
        doorByProvince: z.partialRecord(province, cents),
        pudoCents: cents,
      }),
    ),
    default: { doorDefaultCents: 12_000, doorByProvince: {}, pudoCents: 6_500 },
  },
  "shipping.pickup": {
    group: "Shipping",
    label: "Studio pickup",
    description: "Offer free collection from your address, with the hours customers can collect.",
    schema: z.object({ enabled: z.boolean(), address: z.string().max(240), hours: z.string().max(240) }),
    default: { enabled: false, address: "", hours: "" },
  },
  "shipping.pudo": {
    group: "Shipping",
    label: "Pudo",
    description:
      "Pudo delivers every order: to a Pudo locker the customer chooses, or to their door. With Pudo switched on in Integrations, customers search for their locker at checkout and pay Pudo's live price to that locker, or to their address, plus your markup below; you book, print labels and track from the order. Without it, customers type their locker's name, pay the prices under Pudo flat rates, and you book in the Pudo portal. The flat rates are also used if Pudo does not answer in time.",
    schema: z
      .object({
        enabled: z.boolean(),
        finderUrl: z.union([z.url(), z.literal("")]),
        // Defaults so a value saved before these existed (or sent without them) stays valid.
        /** How parcels reach Pudo: a courier collects from the store address, or you drop them at a locker. */
        origin: z.enum(["collect", "dropoff"]).default("collect"),
        originLockerId: z.string().trim().max(20).default(""),
        markupPercent: z.number().int().min(0).max(300).default(0),
        markupFlatCents: cents.default(0),
        roundUpToCents: cents.max(10_000).default(0),
      })
      .refine((v) => v.origin !== "dropoff" || v.originLockerId.length > 0, {
        path: ["originLockerId"],
        message: "Enter the code of the locker you drop parcels at",
      }),
    default: {
      enabled: true,
      finderUrl: "https://www.pudo.co.za",
      origin: "collect",
      originLockerId: "",
      markupPercent: 0,
      markupFlatCents: 0,
      roundUpToCents: 0,
    },
  },
  "accounts.signin": {
    group: "Customers",
    label: "Customer sign-in",
    description:
      "Customers can always check out as a guest. With an account they see their orders, saved addresses and wishlist. They sign in with a link or code sent to their email. Google sign-in needs the Google provider switched on in Supabase first (Authentication, Sign In / Providers).",
    schema: z.object({
      googleEnabled: z.boolean(),
    }),
    default: { googleEnabled: false },
  },
  "shipping.booking": {
    group: "Shipping",
    label: "Pudo bookings and tracking",
    description:
      "Used when you book Pudo from an order. When a courier collects, it collects from the address in Store profile.",
    schema: z.object({
      collectionInstructions: z.string().max(240),
      trackingUrlTemplate: z.union([
        z
          .string()
          .max(300)
          .regex(/\{ref\}/, "Must contain {ref}"),
        z.literal(""),
      ]),
      trackEveryMinutes: z.number().int().min(30).max(1_440),
    }),
    default: {
      collectionInstructions: "",
      trackingUrlTemplate: "",
      trackEveryMinutes: 60,
    },
  },
  "gifting.message": {
    group: "Gifting",
    label: "Gift message card",
    description: "Maximum length of the message printed on the gift card.",
    schema: z.object({ maxLength: z.number().int().min(20).max(1_000) }),
    default: { maxLength: 250 },
  },
  "returns.policy": {
    group: "Returns",
    label: "Returns window",
    description:
      "Days after delivery that standard items can be returned. Customised items (baptism shirts) are never returnable unless faulty.",
    schema: z.object({ windowDays: z.number().int().min(0).max(365) }),
    default: { windowDays: 30 },
  },
  "recovery.abandoned_cart": {
    group: "Marketing",
    label: "Abandoned cart reminders",
    description:
      "Reminders sent to customers who entered contact details but did not pay. WhatsApp is only sent to customers who opted in.",
    schema: z.object({
      enabled: z.boolean(),
      emailDelaysMinutes: z
        .array(
          z
            .number()
            .int()
            .min(15)
            .max(7 * 24 * 60),
        )
        .max(3),
      whatsappEnabled: z.boolean(),
      whatsappDelayMinutes: z
        .number()
        .int()
        .min(15)
        .max(7 * 24 * 60),
    }),
    default: {
      enabled: true,
      emailDelaysMinutes: [60, 1_440],
      whatsappEnabled: true,
      whatsappDelayMinutes: 60,
    },
  },
  "quotes.terms": {
    group: "Orders",
    label: "Group quotes",
    description:
      "Churches, schools and teams ask for a quote on the Group orders page. When you send a quote, the customer gets a link to pay it. Stock is held until the quote expires.",
    schema: z.object({
      validityDays: z.number().int().min(1).max(60),
      minimumQuantity: z.number().int().min(1).max(10_000),
      responseDays: z.number().int().min(1).max(30),
    }),
    default: { validityDays: 14, minimumQuantity: 10, responseDays: 2 },
  },
  "reviews.moderation": {
    group: "Marketing",
    label: "Review moderation",
    description:
      "Reviews come only from customers who bought the item. Approve them in Reviews before they show, or publish verified reviews straight away.",
    schema: z.object({ autoApprove: z.boolean(), minRatingToAutoApprove: z.number().int().min(1).max(5) }),
    default: { autoApprove: false, minRatingToAutoApprove: 4 },
  },
  "reviews.request": {
    group: "Marketing",
    label: "Review requests",
    description: "Days after delivery to email the customer asking for a review.",
    schema: z.object({ enabled: z.boolean(), delayDays: z.number().int().min(1).max(60) }),
    default: { enabled: true, delayDays: 7 },
  },
  "tax.vat": {
    group: "Tax",
    label: "VAT",
    description:
      "Switch on once VAT registered. Prices are VAT-inclusive; invoices then show the VAT amount.",
    schema: z.object({
      enabled: z.boolean(),
      ratePercent: z.number().min(0).max(100),
      vatNumber: z.string().max(20),
    }),
    default: { enabled: false, ratePercent: 15, vatNumber: "" },
  },
  "logs.retention": {
    group: "System",
    label: "Log retention",
    description: "How long logs are kept before the nightly clean-up removes them.",
    schema: z.object({
      auditDays: z.number().int().min(365).max(3_650),
      apiCallDays: z.number().int().min(7).max(730),
      webhookDays: z.number().int().min(30).max(730),
      notificationDays: z.number().int().min(30).max(730),
      completedJobDays: z.number().int().min(1).max(365),
    }),
    default: {
      auditDays: 730,
      apiCallDays: 90,
      webhookDays: 180,
      notificationDays: 180,
      completedJobDays: 14,
    },
  },
  "design.theme": {
    group: "Design",
    label: "Brand colours and shape",
    description:
      "The storefront's accent colours, text colour, corner style and button shape. Colours are checked for readability before they are saved.",
    schema: z
      .object({
        gold: hex,
        goldDeep: hex,
        ink: hex,
        corners: z.enum(["sharp", "soft", "round"]),
        buttons: z.enum(["pill", "rounded", "square"]),
        headingFont: z.enum(["serif", "sans"]),
      })
      .superRefine((v, ctx) => {
        const check = (path: string, ratio: number, min: number, what: string) => {
          if (ratio < min)
            ctx.addIssue({
              code: "custom",
              path: [path],
              message: `${what} is ${ratio}:1. It needs at least ${min}:1 to be readable.`,
            });
        };
        check("ink", contrastRatio(v.ink, "#ffffff"), 7, "Text on white");
        check("goldDeep", contrastRatio(v.goldDeep, "#ffffff"), 4.5, "Accent text on white");
        check("gold", contrastRatio(v.gold, v.ink), 4.5, "Accent on the text colour");
      }),
    default: {
      gold: "#b8975a",
      goldDeep: "#8c6d32",
      ink: "#111111",
      corners: "soft",
      buttons: "pill",
      headingFont: "serif",
    },
  },
  "design.brand": {
    group: "Design",
    label: "Logo and icon",
    description:
      "Your logo in the header and the icon shown in browser tabs. Without a logo the store name is shown.",
    schema: z.object({
      logoMediaId: z.union([z.uuid(), z.literal("")]),
      logoHeight: z.number().int().min(16).max(64),
      faviconMediaId: z.union([z.uuid(), z.literal("")]),
    }),
    default: { logoMediaId: "", logoHeight: 28, faviconMediaId: "" },
  },
} as const;

export type SettingKey = keyof typeof settingDefinitions;
export type SettingValue<K extends SettingKey> = z.infer<(typeof settingDefinitions)[K]["schema"]>;

export const SETTING_KEYS = Object.keys(settingDefinitions) as SettingKey[];

export function isSensitiveSetting(key: SettingKey): boolean {
  return "sensitive" in settingDefinitions[key] && settingDefinitions[key].sensitive === true;
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(settingDefinitions, key);
}
