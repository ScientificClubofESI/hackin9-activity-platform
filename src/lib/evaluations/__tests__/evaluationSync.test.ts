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
  requireTechSession: vi.fn(),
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

vi.mock("@/lib/db/pg", () => ({
  withPgTransaction: async <T>(fn: (tx: TxClient) => Promise<T>): Promise<T> => {
    const tx: TxClient = {
      async query<R>(sql: string, values: unknown[] = []) {
        if (sql.includes("FROM teams WHERE number = $1")) {
          const team = dbState.teams.find((t) => t.number === values[0]);
          return { rows: (team ? [{ number: team.number }] : []) as R[], rowCount: team ? 1 : 0 };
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
            window_open: false,
            opened_at: null,
            closed_at: null,
          });
          return { rows: [] as R[], rowCount: 1 };
        }
        if (sql.includes("SET window_open = true")) {
          const p = dbState.presentations.get(values[0] as number);
          if (p && p.status === "current") {
            p.window_open = true;
            p.opened_at = p.opened_at ?? "2026-12-03T10:00:00.000Z";
          }
          return { rows: [] as R[], rowCount: p ? 1 : 0 };
        }
        if (sql.includes("SET window_open = false") && !sql.includes("finished")) {
          const p = dbState.presentations.get(values[0] as number);
          if (p && p.status === "current") {
            p.window_open = false;
          }
          return { rows: [] as R[], rowCount: p ? 1 : 0 };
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
          return { rows: [] as R[], rowCount: 0 };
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
    const { executePresentationAction } = await import("@/lib/evaluations/service");

    expect(routeModule.dynamic).toBe("force-dynamic");

    // 1. Initial closed
    let res = await routeModule.GET();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toEqual({ state: "closed" });

    // 2. Set current -> still closed until window opened
    await executePresentationAction("set_current", 1);
    res = await routeModule.GET();
    expect(await res.json()).toEqual({ state: "closed" });

    // 3. Open window -> open for Team 1; broadcast happened strictly AFTER commit
    eventsLog.length = 0;
    await executePresentationAction("open_window", 1);
    expect(eventsLog).toEqual(["commit", "broadcast:evaluation_window_updated"]);
    res = await routeModule.GET();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toEqual({
      state: "open",
      team: { number: 1, name: "Team Alpha" },
    });

    // 4. Close window -> closed
    await executePresentationAction("close_window", 1);
    res = await routeModule.GET();
    expect(await res.json()).toEqual({ state: "closed" });

    // 5. Re-open then finish Team 1 -> closed, then Team 2 opens -> returns Team 2
    await executePresentationAction("open_window", 1);
    await executePresentationAction("finish", 1);
    res = await routeModule.GET();
    expect(await res.json()).toEqual({ state: "closed" });

    await executePresentationAction("set_current", 2);
    await executePresentationAction("open_window", 2);
    res = await routeModule.GET();
    expect(await res.json()).toEqual({
      state: "open",
      team: { number: 2, name: "Team Beta" },
    });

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
});
