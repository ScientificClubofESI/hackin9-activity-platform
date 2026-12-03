import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TxClient } from "@/lib/movements/cancellations";

vi.mock("server-only", () => ({}));

const mockCookies = vi.fn();
const mockHeaders = vi.fn();
const mockGetSession = vi.fn();
const mockHttpSend = vi.fn();
const mockRemoveChannel = vi.fn();
const mockChannelFactory = vi.fn();

interface PresRow {
  team_number: number;
  status: "upcoming" | "current" | "finished";
  window_open: boolean;
  opened_at: string | null;
  closed_at: string | null;
}

const dbState = {
  teams: [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ],
  presentations: new Map<number, PresRow>(),
};

vi.mock("next/headers", () => ({
  cookies: () => mockCookies(),
  headers: () => mockHeaders(),
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: () => mockGetSession(),
  requireTechSession: vi.fn().mockResolvedValue({ ok: true, session: { role: "tech" } }),
}));

vi.mock("@/lib/config/loader", () => ({
  getConfig: () => ({
    settings: {
      event_name: "HackIn9",
      modules: { points: true, evaluation: true },
    },
    offers: {
      presentation_slot: { base_duration_minutes: 5 },
    },
    evaluation: {
      enabled: true,
      scale: { min: 1, max: 5 },
      justification: { min_length: 10, max_length: 300 },
      ui_language: "en",
      one_submission_per_device_per_team: true,
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: () => ({
    channel: (name: string) => {
      mockChannelFactory(name);
      return {
        httpSend: (...args: unknown[]) => mockHttpSend(...args),
      };
    },
    removeChannel: (...args: unknown[]) => mockRemoveChannel(...args),
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const builder = {
        select() {
          return builder;
        },
        eq(col: string, val: unknown) {
          filters[col] = val;
          return builder;
        },
        async maybeSingle() {
          if (table === "presentations") {
            const match = Array.from(dbState.presentations.values()).find(
              (p) =>
                (filters.status === undefined || p.status === filters.status) &&
                (filters.window_open === undefined ||
                  p.window_open === filters.window_open) &&
                (filters.team_number === undefined ||
                  p.team_number === filters.team_number),
            );
            return { data: match ?? null, error: null };
          }
          if (table === "teams") {
            const match = dbState.teams.find(
              (t) =>
                filters.number === undefined || t.number === filters.number,
            );
            return { data: match ?? null, error: null };
          }
          throw new Error(`Unexpected table ${table}`);
        },
      };
      return builder;
    },
  }),
}));

const eventsLog: string[] = [];
let queryCallCount = 0;

vi.mock("@/lib/db/pg", () => ({
  withPgTransaction: async <T>(fn: (tx: TxClient) => Promise<T>): Promise<T> => {
    const tx: TxClient = {
      async query<R>(sql: string, values: unknown[] = []) {
        queryCallCount += 1;
        if (sql.includes("FROM teams WHERE number = $1")) {
          const team = dbState.teams.find((t) => t.number === values[0]);
          return { rows: (team ? [team] : []) as R[], rowCount: team ? 1 : 0 };
        }
        if (sql.includes("FROM slots WHERE team_number IS NULL")) {
          return { rows: [] as R[], rowCount: 0 };
        }
        if (sql.includes("WHERE status = 'current' AND team_number <> $1")) {
          const match = Array.from(dbState.presentations.values()).find(
            (p) => p.status === "current" && p.team_number !== values[0],
          );
          return {
            rows: (match ? [{ team_number: match.team_number }] : []) as R[],
            rowCount: match ? 1 : 0,
          };
        }
        if (sql.includes("SELECT status, window_open") && sql.includes("FROM presentations")) {
          const p = dbState.presentations.get(values[0] as number);
          return { rows: (p ? [p] : []) as R[], rowCount: p ? 1 : 0 };
        }
        if (sql.includes("SELECT status FROM presentations WHERE team_number = $1")) {
          const p = dbState.presentations.get(values[0] as number);
          return { rows: (p ? [{ status: p.status }] : []) as R[], rowCount: p ? 1 : 0 };
        }
        if (sql.includes("INSERT INTO presentations")) {
          const num = values[0] as number;
          dbState.presentations.set(num, {
            team_number: num,
            status: "current",
            window_open: true,
            opened_at: "2026-12-03T10:00:00.000Z",
            closed_at: null,
          });
          return { rows: [] as R[], rowCount: 1 };
        }
        if (sql.includes("SET status = 'finished'")) {
          const p = dbState.presentations.get(values[0] as number);
          if (p && p.status === "current") {
            p.status = "finished";
            p.window_open = false;
            p.closed_at = "2026-12-03T10:15:00.000Z";
          }
          return { rows: [] as R[], rowCount: p ? 1 : 0 };
        }
        if (sql.includes("SET status = 'upcoming'")) {
          const p = dbState.presentations.get(values[0] as number);
          if (p && p.status === "current") {
            p.status = "upcoming";
            p.window_open = false;
            p.opened_at = null;
            p.closed_at = null;
          }
          return { rows: [] as R[], rowCount: p ? 1 : 0 };
        }
        if (sql.includes("SET status = 'current'")) {
          const p = dbState.presentations.get(values[0] as number);
          if (p && p.status === "finished") {
            p.status = "current";
            p.window_open = true;
            p.closed_at = null;
          }
          return { rows: [] as R[], rowCount: p ? 1 : 0 };
        }
        if (sql.includes("FROM teams t") && sql.includes("WHERE t.number = $1")) {
          const team = dbState.teams.find((t) => t.number === values[0]);
          const pres = team ? dbState.presentations.get(team.number) : undefined;
          return {
            rows: (team
              ? [
                  {
                    team_number: team.number,
                    team_name: team.name,
                    status: pres?.status ?? "upcoming",
                    start_time: "10:15",
                    items: [
                      {
                        id: "e1",
                        score: 5,
                        justification: "Single team live eval",
                        hidden: false,
                      },
                    ],
                  },
                ]
              : []) as R[],
            rowCount: team ? 1 : 0,
          };
        }
        if (sql.includes("SELECT number, name FROM teams")) {
          return { rows: dbState.teams as R[], rowCount: dbState.teams.length };
        }
        if (sql.includes("FROM slots")) {
          return { rows: [] as R[], rowCount: 0 };
        }
        if (sql.includes("FROM presentations")) {
          const rows = Array.from(dbState.presentations.values()).map((p) => ({
            ...p,
            extra_seconds: 0,
          }));
          return { rows: rows as R[], rowCount: rows.length };
        }
        if (sql.includes("FROM evaluations")) {
          return { rows: [{ eval_count: 0 }] as R[], rowCount: 1 };
        }
        if (sql.includes("FROM settings")) {
          return { rows: [] as R[], rowCount: 0 };
        }
        throw new Error(`Unhandled SQL in test: ${sql}`);
      },
    };
    const res = await fn(tx);
    eventsLog.push("commit");
    return res;
  },
}));

describe("Evaluation sync backend & /api/evaluations/current", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbState.presentations.clear();
    eventsLog.length = 0;
    mockHttpSend.mockImplementation(async (event: string) => {
      eventsLog.push(`broadcast:${event}`);
      return { success: true };
    });
    mockRemoveChannel.mockResolvedValue("ok");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("forces dynamic rendering, sets no-store Cache-Control, never touches cookies/headers/session, and tracks every state transition", async () => {
    const routeModule = await import("@/app/api/evaluations/current/route");
    const techPresRoute = await import("@/app/api/tech/presentations/route");
    const { executePresentationAction } = await import("@/lib/evaluations/service");

    expect(routeModule.dynamic).toBe("force-dynamic");

    // 1. Initial closed
    let res = await routeModule.GET();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toEqual({ state: "closed" });

    // 2. Start presentation -> opens window automatically; broadcast sent AFTER commit
    eventsLog.length = 0;
    await executePresentationAction("start", 1);
    expect(eventsLog).toEqual(["commit", "broadcast:evaluation_window_updated"]);
    res = await routeModule.GET();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toEqual({
      state: "open",
      team: { number: 1, name: "Team Alpha" },
    });

    // 3. Cancel start -> returns to closed; Finish -> returns to closed; Reopen -> opens again
    await executePresentationAction("cancel_start", 1);
    expect(await (await routeModule.GET()).json()).toEqual({ state: "closed" });

    await executePresentationAction("start", 1);
    await executePresentationAction("finish", 1);
    expect(await (await routeModule.GET()).json()).toEqual({ state: "closed" });

    await executePresentationAction("reopen", 1);
    expect(await (await routeModule.GET()).json()).toEqual({
      state: "open",
      team: { number: 1, name: "Team Alpha" },
    });

    await executePresentationAction("finish", 1);
    await executePresentationAction("start", 2);
    expect(await (await routeModule.GET()).json()).toEqual({
      state: "open",
      team: { number: 2, name: "Team Beta" },
    });

    // Legacy open_window / close_window / set_current / next_team actions are rejected cleanly
    for (const removedAction of ["open_window", "close_window", "set_current", "next_team"]) {
      const badRes = await techPresRoute.POST(
        new Request("http://localhost/api/tech/presentations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: removedAction, teamNumber: 2 }),
        }),
      );
      expect(badRes.status).toBe(400);
    }

    // Anonymity: /api/evaluations/current never touches cookies, headers, or session
    expect(mockCookies).not.toHaveBeenCalled();
    expect(mockHeaders).not.toHaveBeenCalled();
    expect(mockGetSession).not.toHaveBeenCalled();

    const currentRouteSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/evaluations/current/route.ts"),
      "utf8",
    );
    const evalPostSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/evaluations/route.ts"),
      "utf8",
    );
    for (const src of [currentRouteSrc, evalPostSrc]) {
      expect(src).not.toContain("next/headers");
      expect(src).not.toContain("cookies(");
      expect(src).not.toContain("headers(");
      expect(src).not.toContain("getSession");
      expect(src).not.toContain("requireTeamSession");
    }
  });

  it("logs broadcast errors and timeouts cleanly without breaking requests", async () => {
    vi.useFakeTimers();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { broadcastRealtimeEvent, BROADCAST_TIMEOUT_MS, REALTIME_CHANNEL } =
      await import("@/lib/supabase/realtime");

    // 1. Failure logs cleanly without throwing
    mockHttpSend.mockRejectedValueOnce(new Error("Realtime REST 503"));
    await expect(
      broadcastRealtimeEvent("evaluation_window_updated"),
    ).resolves.toBeUndefined();
    expect(mockChannelFactory).toHaveBeenCalledWith(REALTIME_CHANNEL);
    expect(warnSpy).toHaveBeenCalledWith(
      "[realtime] Failed to broadcast event",
      expect.objectContaining({
        channel: REALTIME_CHANNEL,
        event: "evaluation_window_updated",
        error: "Realtime REST 503",
      }),
    );

    // 2. Hanging httpSend resolves bounded by BROADCAST_TIMEOUT_MS and logs timeout
    warnSpy.mockClear();
    mockHttpSend.mockImplementationOnce(() => new Promise(() => {}));
    const pending = broadcastRealtimeEvent("evaluation_window_updated");
    await vi.advanceTimersByTimeAsync(BROADCAST_TIMEOUT_MS + 10);
    await expect(pending).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      `[realtime] Broadcast timed out after ${BROADCAST_TIMEOUT_MS}ms`,
      expect.objectContaining({
        channel: REALTIME_CHANNEL,
        event: "evaluation_window_updated",
      }),
    );
  });

  it("supports single-team GET /api/tech/evaluations?team=<n> in ONE query without created_at", async () => {
    const { GET } = await import("@/app/api/tech/evaluations/route");
    queryCallCount = 0;

    const badRes = await GET(
      new Request("http://localhost/api/tech/evaluations?team=abc"),
    );
    expect(badRes.status).toBe(400);
    expect(queryCallCount).toBe(0);

    const okRes = await GET(
      new Request("http://localhost/api/tech/evaluations?team=2"),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Cache-Control")).toContain("no-store");
    expect(queryCallCount).toBe(1);
    const body = (await okRes.json()) as {
      teams: Array<{ teamNumber: number; items: Array<Record<string, unknown>> }>;
    };
    expect(body.teams).toHaveLength(1);
    expect(body.teams[0].teamNumber).toBe(2);
    expect(body.teams[0].items[0]).not.toHaveProperty("created_at");
  });
});
