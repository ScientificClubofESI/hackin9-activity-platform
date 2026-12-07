import { Suspense } from "react";
import type { Metadata } from "next";
import { IntroScreen } from "@/components/intro/IntroScreen";
import { INTRO_STORAGE_KEY } from "@/components/intro/introState";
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

const introBootScript = `(function(){try{if(sessionStorage.getItem(${JSON.stringify(INTRO_STORAGE_KEY)})!=="1"&&!(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)){document.documentElement.dataset.introPending="1";}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="scrollbar-default" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: introBootScript }} />
      </head>
      <body className="min-h-screen bg-[var(--color-background)] text-[var(--color-text-primary)] antialiased">
        <IntroScreen>
          <Suspense fallback={null}>
            <NavigationProgress />
          </Suspense>
          {children}
        </IntroScreen>
      </body>
    </html>
  );
}
