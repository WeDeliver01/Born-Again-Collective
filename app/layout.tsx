import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Born Again Collective", template: "%s | Born Again Collective" },
  description: "Christian apparel, baptism shirts and gift boxes.",
};

/**
 * Every page reads live data (prices, stock, settings, theme), and the Docker build has no
 * database, so nothing is pre-rendered at build time.
 */
export const dynamic = "force-dynamic";

export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-ZA">
      <body>{children}</body>
    </html>
  );
}
