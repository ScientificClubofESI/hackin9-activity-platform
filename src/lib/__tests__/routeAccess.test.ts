import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let activeCookieValue: string | undefined;
const mockRedirect = vi.fn((target: string) => {
  throw new Error(`NEXT_REDIRECT:${target}`);
});
const mockNotFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "hackin_session" && activeCookieValue
        ? { value: activeCookieValue }
        : undefined,
    set: vi.fn(),
  }),
  headers: async () => new Map(),
}));

vi.mock("next/navigation", () => ({
  redirect: (target: string) => mockRedirect(target),
  notFound: () => mockNotFound(),
}));

vi.mock("@/lib/config/loader", () => ({
  getConfig: () => ({
    settings: {
      event_name: "HackIn9",
      timezone: "Africa/Algiers",
      labels: {
        team: "Team",
        technical_team: "Tech Team",
        currency_name: "Hack Points",
        currency_short: "HP",
      },
      teams: { default_name_template: "Team {number}" },
      modules: { points: true, evaluation: true },
    },
    teams: [{ number: 1, code: "1111", members: ["Alice"] }],
    access: {
      code_length: 4,
      session_duration_hours: 12,
      max_failed_attempts: 5,
      lockout_minutes: 2,
    },
    scoring: { starting_points: 100 },
    evaluation: {
      enabled: true,
      scale: { min: 1, max: 5 },
      justification: { min_length: 10, max_length: 300 },
      ui_language: "en",
      one_submission_per_device_per_team: true,
    },
    activities: [],
    organizers: ["Alice"],
    offers: {
      slot_purchase: {
        cost: 30,
        slots_count: 6,
        first_start: "14:00",
        slot_minutes: 10,
      },
      extra_time: { base_duration_minutes: 7, tiers: [] },
      transfers: { enabled: true, max_amount: 50 },
    },
  }),
}));

const noopChain = () => {
  const result = { data: [], error: null };
  const singleResult = { data: null, error: null };
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    eq: () => chain,
    neq: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: async () => singleResult,
    single: async () => singleResult,
    then: (resolve: (v: unknown) => void) => resolve(result),
  };
  return chain;
};

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: () => ({
    from: () => noopChain(),
  }),
}));

vi.mock("@/lib/db/pg", () => ({
  getPgPool: () => ({
    query: async () => ({ rows: [{ ok: 1 }] }),
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release: () => undefined,
    }),
  }),
  withPgQuery: async (fn: (client: unknown) => Promise<unknown>) =>
    fn({
      query: async () => ({ rows: [] }),
    }),
  withPgTransaction: async (fn: (client: unknown) => Promise<unknown>) =>
    fn({
      query: async () => ({ rows: [] }),
    }),
}));

vi.mock("@/lib/supabase/realtime", () => ({
  broadcastRealtimeEvent: async () => undefined,
}));

vi.mock("@/lib/auth/loginService", () => ({
  loginWithConfig: async () => ({
    ok: false as const,
    status: 401 as const,
    error: "Invalid access code.",
  }),
  resetTeamLoginAttempts: async () => true,
}));

let mockTeamName = "Alpha";
let mockTeamNeedsSetup = false;

vi.mock("@/lib/team/historyService", () => ({
  getTeamHistoryData: async () => ({
    eventName: "HackIn9",
    labels: { currency_short: "HP", currency_name: "Hack Points", team: "Team" },
    team: { number: 1, name: mockTeamName },
    members: [],
    total: 100,
    activities: [],
    otherEntries: [],
  }),
}));

vi.mock("@/lib/teams/teamStatus", () => ({
  getTeamNamingStatus: async (teamNumber: number) => ({
    number: teamNumber,
    name: mockTeamName,
    defaultNameTemplate: "Team {number}",
    needsSetup: mockTeamNeedsSetup,
  }),
}));

vi.mock("@/lib/teams/nameService", () => ({
  claimTeamName: async (teamNumber: number, rawName: string) => ({
    ok: true as const,
    team: { number: teamNumber, name: rawName.trim() },
  }),
  updateOwnTeamName: async (teamNumber: number, rawName: string) => ({
    ok: true as const,
    team: { number: teamNumber, name: rawName.trim() },
  }),
  techRenameTeam: async (teamNumber: number, rawName: string) => ({
    ok: true as const,
    team: { number: teamNumber, name: rawName.trim() },
  }),
  techResetTeamName: async (teamNumber: number) => ({
    ok: true as const,
    team: { number: teamNumber, name: `Team ${teamNumber}` },
  }),
}));

type AuthState = "none" | "team" | "tech";

interface RouteCase {
  routePath: string;
  apiFile: string;
  tier: "public" | "authenticated" | "team" | "tech";
  invoke: () => Promise<Response>;
}

function collectApiFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectApiFiles(full));
    } else if (entry === "route.ts") {
      out.push(path.relative(process.cwd(), full).replace(/\\/g, "/"));
    }
  }
  return out.sort();
}

const dummyCtx = <T extends Record<string, string>>(params: T) => ({
  params: Promise.resolve(params),
});

const jsonReq = (url: string, body: unknown = {}) =>
  new Request(`http://localhost:3000${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

let teamToken = "";
let techToken = "";

describe("table-driven route access control audit", () => {
  beforeAll(async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
    process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/postgres";
    process.env.SESSION_SECRET = "test-session-secret-minimum-32-chars-ok";

    const { createSessionToken } = await import("@/lib/auth/session");
    teamToken = await createSessionToken({ role: "team", teamNumber: 1 }, 2);
    techToken = await createSessionToken({ role: "tech", teamNumber: null }, 2);
  });

  function setRole(state: AuthState) {
    if (state === "none") activeCookieValue = undefined;
    else if (state === "team") activeCookieValue = teamToken;
    else activeCookieValue = techToken;
  }

  const routeMatrix: RouteCase[] = [
    // Public API routes (allowlist)
    {
      routePath: "GET /api/auth/options",
      apiFile: "src/app/api/auth/options/route.ts",
      tier: "public",
      invoke: async () => (await import("@/app/api/auth/options/route")).GET(),
    },
    {
      routePath: "POST /api/auth/login",
      apiFile: "src/app/api/auth/login/route.ts",
      tier: "public",
      invoke: async () =>
        (await import("@/app/api/auth/login/route")).POST(
          jsonReq("/api/auth/login", { target: 1, code: "0000" }),
        ),
    },
    {
      routePath: "POST /api/evaluations",
      apiFile: "src/app/api/evaluations/route.ts",
      tier: "public",
      invoke: async () =>
        (await import("@/app/api/evaluations/route")).POST(
          jsonReq("/api/evaluations", {}),
        ),
    },
    {
      routePath: "GET /api/evaluations/current",
      apiFile: "src/app/api/evaluations/current/route.ts",
      tier: "public",
      invoke: async () =>
        (await import("@/app/api/evaluations/current/route")).GET(),
    },
    {
      routePath: "GET /api/health",
      apiFile: "src/app/api/health/route.ts",
      tier: "public",
      invoke: async () => (await import("@/app/api/health/route")).GET(),
    },

    // Any authenticated session routes (team or tech)
    {
      routePath: "GET /api/auth/me",
      apiFile: "src/app/api/auth/me/route.ts",
      tier: "authenticated",
      invoke: async () => (await import("@/app/api/auth/me/route")).GET(),
    },
    {
      routePath: "POST /api/auth/logout",
      apiFile: "src/app/api/auth/logout/route.ts",
      tier: "authenticated",
      invoke: async () => (await import("@/app/api/auth/logout/route")).POST(),
    },

    // Team-only routes
    {
      routePath: "GET /api/team/history",
      apiFile: "src/app/api/team/history/route.ts",
      tier: "team",
      invoke: async () => (await import("@/app/api/team/history/route")).GET(),
    },
    {
      routePath: "POST /api/team/name",
      apiFile: "src/app/api/team/name/route.ts",
      tier: "team",
      invoke: async () =>
        (await import("@/app/api/team/name/route")).POST(
          jsonReq("/api/team/name", { name: "Alpha Squad" }),
        ),
    },
    {
      routePath: "PATCH /api/team/name",
      apiFile: "src/app/api/team/name/route.ts",
      tier: "team",
      invoke: async () =>
        (await import("@/app/api/team/name/route")).PATCH(
          jsonReq("/api/team/name", { name: "Alpha Squad" }),
        ),
    },

    // Tech-only routes
    {
      routePath: "GET /api/tech/organizers",
      apiFile: "src/app/api/tech/organizers/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/organizers/route")).GET(),
    },
    {
      routePath: "POST /api/tech/organizers",
      apiFile: "src/app/api/tech/organizers/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/organizers/route")).POST(
          jsonReq("/api/tech/organizers", { name: "Alice" }),
        ),
    },
    {
      routePath: "GET /api/tech/activities",
      apiFile: "src/app/api/tech/activities/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/route")).GET(),
    },
    {
      routePath: "POST /api/tech/activities",
      apiFile: "src/app/api/tech/activities/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/route")).POST(
          jsonReq("/api/tech/activities", {}),
        ),
    },
    {
      routePath: "GET /api/tech/activities/[id]",
      apiFile: "src/app/api/tech/activities/[id]/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/[id]/route")).GET(
          new Request("http://localhost:3000/api/tech/activities/a1"),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "PATCH /api/tech/activities/[id]",
      apiFile: "src/app/api/tech/activities/[id]/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/[id]/route")).PATCH(
          jsonReq("/api/tech/activities/a1", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "DELETE /api/tech/activities/[id]",
      apiFile: "src/app/api/tech/activities/[id]/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/[id]/route")).DELETE(
          jsonReq("/api/tech/activities/a1", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "POST /api/tech/activities/[id]",
      apiFile: "src/app/api/tech/activities/[id]/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/[id]/route")).POST(
          jsonReq("/api/tech/activities/a1", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "GET /api/tech/activities/[id]/checkin",
      apiFile: "src/app/api/tech/activities/[id]/checkin/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/[id]/checkin/route")).GET(
          new Request("http://localhost:3000/api/tech/activities/a1/checkin"),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "POST /api/tech/activities/[id]/checkin/cancel",
      apiFile: "src/app/api/tech/activities/[id]/checkin/cancel/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import("@/app/api/tech/activities/[id]/checkin/cancel/route")
        ).POST(
          jsonReq("/api/tech/activities/a1/checkin/cancel", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "POST /api/tech/activities/[id]/checkin/validate",
      apiFile: "src/app/api/tech/activities/[id]/checkin/validate/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import("@/app/api/tech/activities/[id]/checkin/validate/route")
        ).POST(
          jsonReq("/api/tech/activities/a1/checkin/validate", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "GET /api/tech/activities/[id]/counter",
      apiFile: "src/app/api/tech/activities/[id]/counter/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/activities/[id]/counter/route")).GET(
          new Request("http://localhost:3000/api/tech/activities/a1/counter"),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "POST /api/tech/activities/[id]/counter-state",
      apiFile: "src/app/api/tech/activities/[id]/counter-state/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import("@/app/api/tech/activities/[id]/counter-state/route")
        ).POST(
          jsonReq("/api/tech/activities/a1/counter-state", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "POST /api/tech/activities/[id]/pitch-state",
      apiFile: "src/app/api/tech/activities/[id]/pitch-state/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import("@/app/api/tech/activities/[id]/pitch-state/route")
        ).POST(
          jsonReq("/api/tech/activities/a1/pitch-state", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "POST /api/tech/activities/[id]/ranking-state",
      apiFile: "src/app/api/tech/activities/[id]/ranking-state/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import("@/app/api/tech/activities/[id]/ranking-state/route")
        ).POST(
          jsonReq("/api/tech/activities/a1/ranking-state", {}),
          dummyCtx({ id: "a1" }),
        ),
    },
    {
      routePath: "GET /api/tech/evaluations",
      apiFile: "src/app/api/tech/evaluations/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/evaluations/route")).GET(),
    },
    {
      routePath: "PATCH /api/tech/evaluations",
      apiFile: "src/app/api/tech/evaluations/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/evaluations/route")).PATCH(
          jsonReq("/api/tech/evaluations", {}),
        ),
    },
    {
      routePath: "GET /api/tech/evaluations/present",
      apiFile: "src/app/api/tech/evaluations/present/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/evaluations/present/route")).GET(),
    },
    {
      routePath: "GET /api/tech/movements",
      apiFile: "src/app/api/tech/movements/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/movements/route")).GET(
          new Request("http://localhost:3000/api/tech/movements?teamNumber=1"),
        ),
    },
    {
      routePath: "POST /api/tech/movements/cancel",
      apiFile: "src/app/api/tech/movements/cancel/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/movements/cancel/route")).POST(
          jsonReq("/api/tech/movements/cancel", {}),
        ),
    },
    {
      routePath: "POST /api/tech/movements/correct",
      apiFile: "src/app/api/tech/movements/correct/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/movements/correct/route")).POST(
          jsonReq("/api/tech/movements/correct", {}),
        ),
    },
    {
      routePath: "POST /api/tech/movements/manual",
      apiFile: "src/app/api/tech/movements/manual/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/movements/manual/route")).POST(
          jsonReq("/api/tech/movements/manual", {}),
        ),
    },
    {
      routePath: "GET /api/tech/presentations",
      apiFile: "src/app/api/tech/presentations/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/presentations/route")).GET(),
    },
    {
      routePath: "POST /api/tech/presentations",
      apiFile: "src/app/api/tech/presentations/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/presentations/route")).POST(
          jsonReq("/api/tech/presentations", {}),
        ),
    },
    {
      routePath: "GET /api/tech/purchases",
      apiFile: "src/app/api/tech/purchases/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/purchases/route")).GET(),
    },
    {
      routePath: "POST /api/tech/purchases/slots",
      apiFile: "src/app/api/tech/purchases/slots/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/purchases/slots/route")).POST(
          jsonReq("/api/tech/purchases/slots", {}),
        ),
    },
    {
      routePath: "POST /api/tech/purchases/slots/close",
      apiFile: "src/app/api/tech/purchases/slots/close/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/purchases/slots/close/route")).POST(
          jsonReq("/api/tech/purchases/slots/close", {}),
        ),
    },
    {
      routePath: "POST /api/tech/purchases/time",
      apiFile: "src/app/api/tech/purchases/time/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/purchases/time/route")).POST(
          jsonReq("/api/tech/purchases/time", {}),
        ),
    },
    {
      routePath: "POST /api/tech/purchases/time/close",
      apiFile: "src/app/api/tech/purchases/time/close/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/purchases/time/close/route")).POST(
          jsonReq("/api/tech/purchases/time/close", {}),
        ),
    },
    {
      routePath: "GET /api/tech/ranking",
      apiFile: "src/app/api/tech/ranking/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/ranking/route")).GET(),
    },
    {
      routePath: "GET /api/tech/teams",
      apiFile: "src/app/api/tech/teams/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/teams/route")).GET(),
    },
    {
      routePath: "GET /api/tech/teams/[number]",
      apiFile: "src/app/api/tech/teams/[number]/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/teams/[number]/route")).GET(
          new Request("http://localhost:3000/api/tech/teams/1"),
          dummyCtx({ number: "1" }),
        ),
    },
    {
      routePath: "POST /api/tech/teams/[number]/members",
      apiFile: "src/app/api/tech/teams/[number]/members/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/teams/[number]/members/route")).POST(
          jsonReq("/api/tech/teams/1/members", { name: "New Member" }),
          dummyCtx({ number: "1" }),
        ),
    },
    {
      routePath: "PATCH /api/tech/teams/[number]/members/[memberId]",
      apiFile: "src/app/api/tech/teams/[number]/members/[memberId]/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import(
            "@/app/api/tech/teams/[number]/members/[memberId]/route"
          )
        ).PATCH(
          new Request("http://localhost:3000/api/tech/teams/1/members/1", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Updated Member" }),
          }),
          dummyCtx({ number: "1", memberId: "1" }),
        ),
    },
    {
      routePath: "DELETE /api/tech/teams/[number]/members/[memberId]",
      apiFile: "src/app/api/tech/teams/[number]/members/[memberId]/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import(
            "@/app/api/tech/teams/[number]/members/[memberId]/route"
          )
        ).DELETE(
          new Request("http://localhost:3000/api/tech/teams/1/members/1", {
            method: "DELETE",
          }),
          dummyCtx({ number: "1", memberId: "1" }),
        ),
    },
    {
      routePath: "POST /api/tech/teams/[number]/rename",
      apiFile: "src/app/api/tech/teams/[number]/rename/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/teams/[number]/rename/route")).POST(
          jsonReq("/api/tech/teams/1/rename", { name: "Renamed Alpha" }),
          dummyCtx({ number: "1" }),
        ),
    },
    {
      routePath: "POST /api/tech/teams/[number]/reset-attempts",
      apiFile: "src/app/api/tech/teams/[number]/reset-attempts/route.ts",
      tier: "tech",
      invoke: async () =>
        (
          await import("@/app/api/tech/teams/[number]/reset-attempts/route")
        ).POST(
          jsonReq("/api/tech/teams/1/reset-attempts", {}),
          dummyCtx({ number: "1" }),
        ),
    },
    {
      routePath: "POST /api/tech/teams/[number]/reset-name",
      apiFile: "src/app/api/tech/teams/[number]/reset-name/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/teams/[number]/reset-name/route")).POST(
          jsonReq("/api/tech/teams/1/reset-name", {}),
          dummyCtx({ number: "1" }),
        ),
    },
    {
      routePath: "GET /api/tech/transfers",
      apiFile: "src/app/api/tech/transfers/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/transfers/route")).GET(),
    },
    {
      routePath: "POST /api/tech/transfers",
      apiFile: "src/app/api/tech/transfers/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/transfers/route")).POST(
          jsonReq("/api/tech/transfers", {}),
        ),
    },
    {
      routePath: "POST /api/tech/transfers/cancel",
      apiFile: "src/app/api/tech/transfers/cancel/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/transfers/cancel/route")).POST(
          jsonReq("/api/tech/transfers/cancel", {}),
        ),
    },
    {
      routePath: "GET /api/tech/wheel",
      apiFile: "src/app/api/tech/wheel/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/wheel/route")).GET(),
    },
    {
      routePath: "POST /api/tech/wheel/spin",
      apiFile: "src/app/api/tech/wheel/spin/route.ts",
      tier: "tech",
      invoke: async () =>
        (await import("@/app/api/tech/wheel/spin/route")).POST(
          jsonReq("/api/tech/wheel/spin", {}),
        ),
    },
  ];

  it("covers 100% of API route files on disk without omissions", () => {
    const onDisk = collectApiFiles(path.join(process.cwd(), "src", "app", "api"));
    const covered = new Set(routeMatrix.map((c) => c.apiFile));
    expect(onDisk).toEqual(Array.from(covered).sort());
  });

  it("enforces exact public allowlist: no extra public API endpoints exist", () => {
    const publicRoutes = routeMatrix
      .filter((c) => c.tier === "public")
      .map((c) => c.routePath)
      .sort();
    expect(publicRoutes).toEqual([
      "GET /api/auth/options",
      "GET /api/evaluations/current",
      "GET /api/health",
      "POST /api/auth/login",
      "POST /api/evaluations",
    ]);
  });

  for (const entry of routeMatrix) {
    it(`${entry.routePath} (${entry.tier}) enforces auth under none, team, and tech`, async () => {
      if (entry.tier === "public") {
        setRole("none");
        const rNone = await entry.invoke();
        expect(rNone.status).not.toBe(403);
        if (entry.routePath !== "POST /api/auth/login") {
          expect(rNone.status).not.toBe(401);
        }
        return;
      }

      // Unauthenticated -> 401
      setRole("none");
      const rNone = await entry.invoke();
      expect(rNone.status).toBe(401);

      // Team session
      setRole("team");
      const rTeam = await entry.invoke();
      if (entry.tier === "authenticated" || entry.tier === "team") {
        expect(rTeam.status).toBe(200);
      } else {
        expect(rTeam.status).toBe(403);
      }

      // Tech session
      setRole("tech");
      const rTech = await entry.invoke();
      if (entry.tier === "team") {
        expect(rTech.status).toBe(403);
      } else {
        expect(rTech.status).not.toBe(401);
        expect(rTech.status).not.toBe(403);
      }
    });
  }

  it("protects server layouts and pages (/team, /tech/*, /dev/design)", async () => {
    const TeamPage = (await import("@/app/team/page")).default;
    const TeamSetupPage = (await import("@/app/team/setup/page")).default;
    const TechLayout = (await import("@/app/tech/layout")).default;
    const DevDesignPage = (await import("@/app/dev/design/page")).default;
    const PublicEvaluatePage = (await import("@/app/evaluate/page")).default;

    // /evaluate stays accessible without login
    setRole("none");
    expect(() => PublicEvaluatePage()).not.toThrow();

    // /team and /team/setup redirect to / when unauthenticated, and to /tech/ranking for tech
    setRole("none");
    await expect(TeamPage()).rejects.toThrow("NEXT_REDIRECT:/");
    await expect(TeamSetupPage()).rejects.toThrow("NEXT_REDIRECT:/");
    setRole("tech");
    await expect(TeamPage()).rejects.toThrow("NEXT_REDIRECT:/tech/ranking");
    await expect(TeamSetupPage()).rejects.toThrow("NEXT_REDIRECT:/tech/ranking");

    // Team session: unnamed team on /team redirects to /team/setup; named team on /team/setup redirects to /team
    setRole("team");
    mockTeamName = "Team 1";
    mockTeamNeedsSetup = true;
    await expect(TeamPage()).rejects.toThrow("NEXT_REDIRECT:/team/setup");
    await expect(TeamSetupPage()).resolves.toBeTruthy();

    mockTeamName = "Alpha";
    mockTeamNeedsSetup = false;
    await expect(TeamSetupPage()).rejects.toThrow("NEXT_REDIRECT:/team");
    await expect(TeamPage()).resolves.toBeTruthy();

    // /tech/* layout redirects to / when unauthenticated, and to /team for team
    setRole("none");
    await expect(TechLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/");
    setRole("team");
    await expect(TechLayout({ children: null })).rejects.toThrow("NEXT_REDIRECT:/team");

    // /dev/design triggers notFound() outside development
    const prevNodeEnv = process.env.NODE_ENV;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    expect(() => DevDesignPage()).toThrow("NEXT_NOT_FOUND");
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
  });
});
