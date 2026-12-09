import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/lib/brand";
import { UI_TEXT } from "@/lib/i18n";

const MOCK_EVENT_NAME = "HackIn9";

vi.mock("next/font/google", () => ({
  Plus_Jakarta_Sans: () => ({ variable: "--font-jakarta" }),
}));

vi.mock("@/components/intro/IntroScreen", () => ({
  IntroScreen: ({ children }: { children: unknown }) => children,
}));

vi.mock("@/components/ui", () => ({
  NavigationProgress: () => null,
}));

vi.mock("@/lib/config/loader", () => ({
  getConfig: () => ({
    settings: {
      event_name: MOCK_EVENT_NAME,
    },
  }),
}));

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

describe("social preview metadata and robots configuration", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("builds root Open Graph, Twitter, robots, and metadataBase from brand, config, and env", async () => {
    process.env.NEXT_PUBLIC_SITE_URL = "https://preview.example.org";

    const { generateMetadata } = await import("@/app/layout");
    const meta = await generateMetadata();

    expect(meta.metadataBase?.toString()).toBe("https://preview.example.org/");
    expect(meta.title).toEqual({
      default: PRODUCT_NAME,
      template: `%s · ${PRODUCT_NAME}`,
    });
    expect(meta.description).toBe(UI_TEXT.metadata.description(MOCK_EVENT_NAME));
    expect(meta.robots).toEqual({
      index: false,
      follow: false,
    });

    expect(meta.openGraph).toEqual({
      type: "website",
      siteName: PRODUCT_NAME,
      title: `${PRODUCT_NAME} · ${MOCK_EVENT_NAME}`,
      description: UI_TEXT.metadata.description(MOCK_EVENT_NAME),
      images: [
        {
          url: "/opengraph-image.png",
          width: 1200,
          height: 630,
          alt: `${PRODUCT_NAME}, ${MOCK_EVENT_NAME}`,
        },
      ],
    });

    expect(meta.twitter).toEqual({
      card: "summary_large_image",
      title: `${PRODUCT_NAME} · ${MOCK_EVENT_NAME}`,
      description: UI_TEXT.metadata.description(MOCK_EVENT_NAME),
      images: [
        {
          url: "/twitter-image.png",
          width: 1200,
          height: 630,
          alt: `${PRODUCT_NAME}, ${MOCK_EVENT_NAME}`,
        },
      ],
    });
  });

  it("uses Vercel system URL and localhost fallbacks when NEXT_PUBLIC_SITE_URL is unset", async () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "hackin.vercel.app";

    const { generateMetadata } = await import("@/app/layout");
    const vercelMeta = await generateMetadata();
    expect(vercelMeta.metadataBase?.toString()).toBe("https://hackin.vercel.app/");

    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;
    const localMeta = await generateMetadata();
    expect(localMeta.metadataBase?.toString()).toBe("http://localhost:3000/");
  });

  it("ensures no child page or nested layout overrides openGraph or twitter metadata", () => {
    const appDir = path.join(process.cwd(), "src", "app");
    const routeFiles = walkFiles(appDir).filter(
      (filePath) =>
        (filePath.endsWith(`${path.sep}page.tsx`) ||
          filePath.endsWith(`${path.sep}layout.tsx`)) &&
        filePath !== path.join(appDir, "layout.tsx"),
    );

    expect(routeFiles.length).toBeGreaterThan(0);

    for (const filePath of routeFiles) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `${filePath} must not override openGraph`).not.toMatch(
        /\bopenGraph\s*:/,
      );
      expect(content, `${filePath} must not override twitter`).not.toMatch(
        /\btwitter\s*:/,
      );
    }
  });

  it("configures robots.ts to allow crawling (no Disallow or sitemap) while root metadata keeps noindex", async () => {
    const { default: robots } = await import("@/app/robots");
    const result = robots();
    expect(result).toEqual({
      rules: {
        userAgent: "*",
        allow: "/",
      },
    });
    expect(result.sitemap).toBeUndefined();

    const { generateMetadata } = await import("@/app/layout");
    const meta = await generateMetadata();
    expect(meta.robots).toEqual({
      index: false,
      follow: false,
    });
  });

  it("configures X-Robots-Tag: noindex, nofollow on HTML pages and omits it from OG/Twitter image routes", async () => {
    const nextConfigModule = await import("../../../next.config");
    const headerRules = await nextConfigModule.default.headers?.();
    expect(headerRules).toBeDefined();

    const noindexRule = headerRules?.find((rule) =>
      rule.headers.some(
        (header) =>
          header.key === "X-Robots-Tag" &&
          header.value === "noindex, nofollow",
      ),
    );
    expect(noindexRule).toBeDefined();

    const matcher = new RegExp(`^${noindexRule!.source}$`);
    expect(matcher.test("/")).toBe(true);
    expect(matcher.test("/evaluate")).toBe(true);
    expect(matcher.test("/team")).toBe(true);
    expect(matcher.test("/tech/ranking")).toBe(true);

    expect(matcher.test("/opengraph-image.png")).toBe(false);
    expect(matcher.test("/twitter-image.png")).toBe(false);
    expect(matcher.test("/robots.txt")).toBe(false);
    expect(matcher.test("/icon.svg")).toBe(false);
    expect(matcher.test("/api/health")).toBe(false);
    expect(matcher.test("/_next/static/chunk.js")).toBe(false);
  });

  it("ships valid 1200x630 PNG social image conventions under 300 KB and leaves image routes public", () => {
    const appDir = path.join(process.cwd(), "src", "app");
    expect(fs.existsSync(path.join(process.cwd(), "src", "middleware.ts"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(process.cwd(), "src", "proxy.ts"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(appDir, "icon.svg"))).toBe(true);

    for (const baseName of ["opengraph-image", "twitter-image"]) {
      const pngPath = path.join(appDir, `${baseName}.png`);
      const altPath = path.join(appDir, `${baseName}.alt.txt`);
      expect(fs.existsSync(pngPath)).toBe(true);
      expect(fs.existsSync(altPath)).toBe(true);

      const bytes = fs.readFileSync(pngPath);
      expect(bytes.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(bytes.readUInt32BE(16)).toBe(1200);
      expect(bytes.readUInt32BE(20)).toBe(630);
      expect(bytes.length).toBeLessThan(300 * 1024);

      expect(fs.readFileSync(altPath, "utf8")).toBe(
        `${PRODUCT_NAME}, ${MOCK_EVENT_NAME}`,
      );
    }
  });
});
