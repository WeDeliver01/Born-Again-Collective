/**
 * Every third-party integration that is configured in the admin, and the fields each one needs.
 * `secret: true` fields are encrypted at rest, write-only in the admin, and never sent to a browser.
 */

export interface IntegrationField {
  name: string;
  label: string;
  secret: boolean;
  required: boolean;
  help?: string;
  placeholder?: string;
  type?: "text" | "email" | "number" | "url";
}

export interface IntegrationDefinition {
  key: string;
  name: string;
  category: "payments" | "shipping" | "email" | "messaging";
  purpose: string;
  /** Whether a sandbox/live switch makes sense for this provider. */
  hasModes: boolean;
  fields: IntegrationField[];
  docsUrl?: string;
}

export const integrations = [
  {
    key: "yoco",
    name: "Yoco",
    category: "payments",
    purpose: "Card payments on Yoco's hosted checkout page.",
    hasModes: true,
    docsUrl: "https://developer.yoco.com",
    fields: [
      {
        name: "secretKey",
        label: "Secret key",
        secret: true,
        required: true,
        placeholder: "sk_live_...",
        help: "Yoco portal > Selling Online > Payment Gateway > API keys.",
      },
      {
        name: "webhookSecret",
        label: "Webhook signing secret",
        secret: true,
        required: true,
        placeholder: "whsec_...",
        help: "Returned when the webhook is registered. Used to prove a payment notification came from Yoco.",
      },
    ],
  },
  {
    key: "bobpay",
    name: "BobPay",
    category: "payments",
    purpose: "Card and instant EFT payments on BobPay's hosted page.",
    hasModes: true,
    docsUrl: "https://developer.bobpay.co.za",
    fields: [
      { name: "accountCode", label: "Account code", secret: false, required: true },
      { name: "apiToken", label: "API token", secret: true, required: true },
      {
        name: "passphrase",
        label: "Passphrase",
        secret: true,
        required: true,
        help: "Used to check the signature on BobPay notifications.",
      },
      {
        name: "notifyIps",
        label: "Notification IP addresses",
        secret: false,
        required: false,
        placeholder: "Leave blank for BobPay's published addresses",
        help: "Only change this if BobPay tells you their notification servers have moved. Comma separated.",
      },
    ],
  },
  {
    key: "courier_guy",
    name: "The Courier Guy",
    category: "shipping",
    purpose: "Live delivery quotes, waybills, labels and tracking through ShipLogic.",
    hasModes: false,
    docsUrl: "https://www.shiplogic.com/api-docs",
    fields: [
      { name: "apiKey", label: "ShipLogic API key", secret: true, required: true },
      {
        name: "webhookSecret",
        label: "Tracking webhook auth key",
        secret: true,
        required: false,
        help: "Optional. Make up a long random value, enter it here and as the auth key on the ShipLogic tracking webhook. Without it, tracking is still checked on a schedule.",
      },
      {
        name: "accountReference",
        label: "Account reference",
        secret: false,
        required: false,
        help: "Your Courier Guy account number, if your ShipLogic login has more than one.",
      },
    ],
  },
  {
    key: "resend",
    name: "Resend",
    category: "email",
    purpose: "Sends order, account and reminder emails.",
    hasModes: false,
    docsUrl: "https://resend.com/docs",
    fields: [
      { name: "apiKey", label: "API key", secret: true, required: true, placeholder: "re_..." },
      { name: "fromAddress", label: "From address", secret: false, required: true, type: "email" },
      { name: "fromName", label: "From name", secret: false, required: false },
    ],
  },
  {
    key: "smtp",
    name: "SMTP",
    category: "email",
    purpose: "Sends emails through your own mail server. Used when Resend is off.",
    hasModes: false,
    fields: [
      { name: "host", label: "Host", secret: false, required: true, placeholder: "mail.example.co.za" },
      { name: "port", label: "Port", secret: false, required: true, type: "number", placeholder: "587" },
      { name: "username", label: "Username", secret: false, required: true },
      { name: "password", label: "Password", secret: true, required: true },
      { name: "fromAddress", label: "From address", secret: false, required: true, type: "email" },
      { name: "fromName", label: "From name", secret: false, required: false },
    ],
  },
  {
    key: "whatsapp",
    name: "WhatsApp (Meta Cloud API)",
    category: "messaging",
    purpose: "Abandoned cart and delivery messages to customers who opted in.",
    hasModes: false,
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    fields: [
      { name: "phoneNumberId", label: "Phone number ID", secret: false, required: true },
      { name: "businessAccountId", label: "WhatsApp Business account ID", secret: false, required: false },
      { name: "accessToken", label: "Permanent access token", secret: true, required: true },
    ],
  },
] as const satisfies readonly IntegrationDefinition[];

export type IntegrationKey = (typeof integrations)[number]["key"];

export function getIntegration(key: string): IntegrationDefinition | undefined {
  return integrations.find((i) => i.key === key);
}
