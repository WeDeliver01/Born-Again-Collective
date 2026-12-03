import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  base: { app: "born-again-collective" },
  redact: {
    paths: ["*.password", "*.secret", "*.token", "*.apiKey", "*.passphrase", "headers.authorization"],
    censor: "[redacted]",
  },
});
