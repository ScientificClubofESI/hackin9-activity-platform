import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HackIN 2026 — Hack Points",
  description: "HackIN 2026 Hack Points & Live Evaluation Platform",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
