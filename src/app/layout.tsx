import { Suspense } from "react";
import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { IntroScreen } from "@/components/intro/IntroScreen";
import { INTRO_STORAGE_KEY } from "@/components/intro/introState";
import { NavigationProgress } from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";
import { getConfig } from "@/lib/config/loader";
import { resolveSiteUrl } from "@/lib/env.public";
import { UI_TEXT } from "@/lib/i18n";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  let eventName = "";
  try {
    eventName = getConfig().settings.event_name;
  } catch {
    eventName = "";
  }

  const socialTitle = UI_TEXT.metadata.socialTitle(eventName);
  const description = UI_TEXT.metadata.description(eventName);
  const socialImageAlt = UI_TEXT.metadata.socialImageAlt(eventName);
  const siteUrl = resolveSiteUrl();

  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: PRODUCT_NAME,
      template: UI_TEXT.metadata.titleTemplate,
    },
    description,
    robots: {
      index: false,
      follow: false,
    },
    openGraph: {
      type: "website",
      siteName: UI_TEXT.metadata.siteName,
      title: socialTitle,
      description,
      images: [
        {
          url: "/opengraph-image.png",
          width: 1200,
          height: 630,
          alt: socialImageAlt,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description,
      images: [
        {
          url: "/twitter-image.png",
          width: 1200,
          height: 630,
          alt: socialImageAlt,
        },
      ],
    },
  };
}

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});

const introBootScript = `(function(){try{if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches){return;}var seen=sessionStorage.getItem(${JSON.stringify(INTRO_STORAGE_KEY)})==="1";var path=window.location&&window.location.pathname||"/";var isAccess=path==="/"||path==="/access";var nav=typeof performance!=="undefined"&&typeof performance.getEntriesByType==="function"?performance.getEntriesByType("navigation")[0]:null;var isReload=(nav&&nav.type==="reload")||(typeof performance!=="undefined"&&performance.navigation&&performance.navigation.type===1);if(!seen||(isAccess&&isReload)){document.documentElement.dataset.introPending="1";}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} scrollbar-default`}
      suppressHydrationWarning
    >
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
