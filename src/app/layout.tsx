import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HackIN 2026 — Activity Platform",
  description: "HackIN 2026 Hack Points and live presentation evaluation platform",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[var(--color-background)] text-[var(--color-text-primary)] antialiased">
        {children}
      </body>
    </html>
  );
}
