import type { MetadataRoute } from "next";

/**
 * Serves /robots.txt allowing crawling across the app so social link-preview bots
 * (Slackbot, Twitterbot, facebookexternalhit, WhatsApp, Discordbot, LinkedInBot, TelegramBot)
 * can read Open Graph tags and preview images. Search-engine indexing is disabled via
 * `<meta name="robots" content="noindex, nofollow">` and the `X-Robots-Tag` HTTP header.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
    },
  };
}
