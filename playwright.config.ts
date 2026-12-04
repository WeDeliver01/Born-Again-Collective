import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke tests against a running store: `E2E_BASE_URL=https://shop.example pnpm e2e`.
 * They browse, fill a bag and open checkout, but never place an order, so they are safe to run
 * against production after every deploy. Defaults to a local `pnpm dev` on port 3000.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
