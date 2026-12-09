import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("environment loaders", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("throws a clear error when required server variables are missing", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.DATABASE_URL;
    delete process.env.SESSION_SECRET;

    const { getServerEnv } = await import("@/lib/env");

    expect(() => getServerEnv()).toThrow(
      /Invalid or missing server environment variables/,
    );
  });

  it("throws when SESSION_SECRET is shorter than 32 characters", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/postgres";
    process.env.SESSION_SECRET = "too-short";

    const { getServerEnv } = await import("@/lib/env");

    expect(() => getServerEnv()).toThrow(/SESSION_SECRET/);
  });

  it("returns validated server and public env when all values are valid", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/postgres";
    process.env.SESSION_SECRET = "a".repeat(32);

    const { getServerEnv, isCookieSecure } = await import("@/lib/env");
    const { getPublicEnv } = await import("@/lib/env.public");

    expect(getServerEnv().SUPABASE_SECRET_KEY).toBe("sb_secret_test");
    expect(getServerEnv().COOKIE_SECURE).toBe(false);
    expect(isCookieSecure()).toBe(false);
    expect(getPublicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).toBe(
      "sb_publishable_test",
    );

    process.env.COOKIE_SECURE = "true";
    expect(isCookieSecure()).toBe(true);
  });

  it("resolves NEXT_PUBLIC_SITE_URL with Vercel URL and localhost fallbacks", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;

    const { resolveSiteUrl, getPublicEnv } = await import("@/lib/env.public");
    expect(resolveSiteUrl()).toBe("http://localhost:3000");
    expect(getPublicEnv().NEXT_PUBLIC_SITE_URL).toBeUndefined();

    process.env.VERCEL_URL = "preview-hackpoints.vercel.app";
    expect(resolveSiteUrl()).toBe("https://preview-hackpoints.vercel.app");

    process.env.VERCEL_PROJECT_PRODUCTION_URL = "hackpoints-prod.vercel.app";
    expect(resolveSiteUrl()).toBe("https://hackpoints-prod.vercel.app");

    process.env.NEXT_PUBLIC_SITE_URL = "https://custom.hackin.example/";
    expect(resolveSiteUrl()).toBe("https://custom.hackin.example");

    vi.resetModules();
    const { getPublicEnv: getFreshPublicEnv } = await import("@/lib/env.public");
    expect(getFreshPublicEnv().NEXT_PUBLIC_SITE_URL).toBe(
      "https://custom.hackin.example/",
    );
  });

  it("throws when NEXT_PUBLIC_SITE_URL is not a valid URL", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.NEXT_PUBLIC_SITE_URL = "not-a-valid-url";

    const { getPublicEnv, resolveSiteUrl } = await import("@/lib/env.public");
    expect(() => resolveSiteUrl()).toThrow(/NEXT_PUBLIC_SITE_URL/);
    expect(() => getPublicEnv()).toThrow(/NEXT_PUBLIC_SITE_URL/);
  });
});
