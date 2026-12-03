import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("session JWT helper", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      SUPABASE_SECRET_KEY: "sb_secret_test",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/postgres",
      SESSION_SECRET: "test-session-secret-that-is-32-chars-long!",
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("signs and verifies a team session payload", async () => {
    const { createSessionToken, verifySessionToken } = await import(
      "@/lib/auth/session"
    );

    const token = await createSessionToken(
      { role: "team", teamNumber: 3 },
      72,
    );
    const verified = await verifySessionToken(token);
    expect(verified).toEqual({ role: "team", teamNumber: 3 });
  });

  it("signs and verifies a tech session payload", async () => {
    const { createSessionToken, verifySessionToken } = await import(
      "@/lib/auth/session"
    );

    const token = await createSessionToken(
      { role: "tech", teamNumber: null },
      72,
    );
    const verified = await verifySessionToken(token);
    expect(verified).toEqual({ role: "tech", teamNumber: null });
  });

  it("returns null for tampered tokens", async () => {
    const { createSessionToken, verifySessionToken } = await import(
      "@/lib/auth/session"
    );

    const token = await createSessionToken(
      { role: "team", teamNumber: 1 },
      72,
    );
    const tampered = `${token.slice(0, -4)}xxxx`;
    expect(await verifySessionToken(tampered)).toBeNull();
  });
});
