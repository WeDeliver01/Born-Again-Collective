import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  base: { app: "born-again-collective" },
  redact: {
    // Every credential field name in src/server/integrations/registry.ts, plus request secrets.
    paths: [
      "*.password",
      "*.secret",
      "*.token",
      "*.apiKey",
      "*.apiToken",
      "*.passphrase",
      "*.secretKey",
      "*.webhookSecret",
      "*.accessToken",
      "*.appSecret",
      "*.verifyToken",
      "*.secrets",
      "headers.authorization",
      "headers.cookie",
      '*.headers["x-hub-signature-256"]',
    ],
    censor: "[redacted]",
  },
});
