import { Suspense } from "react";
import type { Metadata } from "next";
import { NavigationProgress } from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";
import { getConfig } from "@/lib/config/loader";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  let eventName = "";
  try {
    eventName = getConfig().settings.event_name;
  } catch {
    eventName = "";
  }

  return {
    title: {
      default: PRODUCT_NAME,
      template: `%s · ${PRODUCT_NAME}`,
    },
    description: eventName
      ? `${PRODUCT_NAME} activity points and live presentation evaluation for ${eventName}`
      : `${PRODUCT_NAME} activity points and live presentation evaluation`,
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="scrollbar-default">
      <body className="min-h-screen bg-[var(--color-background)] text-[var(--color-text-primary)] antialiased">
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
