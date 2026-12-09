import type { MetadataRoute } from "next";

/**
 * Serves /robots.txt disallowing search-engine indexing across the entire internal app.
 * Social link-preview crawlers still read Open Graph and Twitter metadata tags.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      disallow: "/",
    },
  };
}
