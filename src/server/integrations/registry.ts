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
  category: "payments" | "shipping" | "email" | "messaging" | "reporting";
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
    key: "pudo",
    name: "Pudo",
    category: "shipping",
    purpose:
      "Locker search and live prices to a locker or the customer's door at checkout (with your markup from Business rules), plus booking, waybills, labels and tracking from the order.",
    hasModes: true,
    docsUrl: "https://api-pudo.co.za",
    fields: [
      {
        name: "apiKey",
        label: "API key",
        secret: true,
        required: true,
        help: "From your Pudo (The Courier Guy Locker) account. Sandbox mode uses Pudo's sandbox, which needs its own key.",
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
    purpose:
      "Abandoned cart and shipping messages to customers who opted in. Customers who reply STOP are opted out.",
    hasModes: false,
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    fields: [
      { name: "phoneNumberId", label: "Phone number ID", secret: false, required: true },
      { name: "businessAccountId", label: "WhatsApp Business account ID", secret: false, required: false },
      {
        name: "accessToken",
        label: "Permanent access token",
        secret: true,
        required: true,
        help: "From a system user in Meta Business settings, with whatsapp_business_messaging permission.",
      },
      {
        name: "abandonedCartTemplate",
        label: "Abandoned cart template name",
        secret: false,
        required: false,
        placeholder: "bag_reminder",
        help: "An approved Utility or Marketing template. Its body takes {{1}} the first name and {{2}} the link to the bag. Leave blank to send no WhatsApp reminders.",
      },
      {
        name: "shippedTemplate",
        label: "Order shipped template name",
        secret: false,
        required: false,
        placeholder: "order_shipped",
        help: "Body takes {{1}} the first name, {{2}} the order number and {{3}} the tracking link.",
      },
      {
        name: "templateLanguage",
        label: "Template language code",
        secret: false,
        required: false,
        placeholder: "en",
        help: "The language the templates were approved in, such as en or en_US.",
      },
      {
        name: "appSecret",
        label: "App secret",
        secret: true,
        required: false,
        help: "Meta app > App settings > Basic. Proves that replies (such as STOP) really came from WhatsApp.",
      },
      {
        name: "verifyToken",
        label: "Webhook verify token",
        secret: true,
        required: false,
        help: "Make up a long random value. Enter it here and as the verify token when you add the webhook in the Meta app.",
      },
      {
        name: "apiVersion",
        label: "Graph API version",
        secret: false,
        required: false,
        placeholder: "v23.0",
        help: "Only change this when Meta retires the version in use.",
      },
    ],
  },
  {
    key: "operandis",
    name: "Operandis",
    category: "reporting",
    purpose:
      "Sends every order (and each change to it) and the product list to Operandis for reporting. Switching it on sends all past orders too.",
    hasModes: false,
    docsUrl: "https://business.operandis.co.za",
    fields: [
      {
        name: "ordersUrl",
        label: "Orders ingest address",
        secret: false,
        required: true,
        type: "url",
        placeholder: "https://business.operandis.co.za/api/v1/businesses/.../stores/.../ingest/orders",
        help: "The address Operandis gives you, ending in /ingest/orders. Products go to the same address ending in /ingest/products.",
      },
      {
        name: "pushKey",
        label: "Push key",
        secret: true,
        required: true,
        placeholder: "myb_...",
        help: "From Operandis. Sent only from the server, never to a browser.",
      },
    ],
  },
] as const satisfies readonly IntegrationDefinition[];

export type IntegrationKey = (typeof integrations)[number]["key"];

export function getIntegration(key: string): IntegrationDefinition | undefined {
  return integrations.find((i) => i.key === key);
}
