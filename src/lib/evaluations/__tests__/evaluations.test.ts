import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { NextResponse } from "next/server";
import type { TxClient } from "@/lib/movements/cancellations";
import { mapPgError } from "@/lib/movements/errors";
import { cryptoShuffle } from "@/lib/purchases/purchasesState";
import {
  buildEvaluationsCsv,
  buildEvaluationsJson,
} from "../exportFormatters";
import {
  cancelStartInTx,
  finishPresentationInTx,
  loadPresentationsOverviewInTx,
  reopenPresentationInTx,
  startPresentationInTx,
} from "../presentationsState";
import {
  computeTeamEvaluationStats,
  countUnicodeCharacters,
  formatGrantedTime,
  validateEvaluationSubmission,
} from "../validation";

const mockRequireTechSession = vi.fn();
const mockGetSession = vi.fn();
const mockCookies = vi.fn();
const mockHeaders = vi.fn();
const mockBroadcast = vi.fn().mockResolvedValue(undefined);

let mockCloseGraceSeconds = 10;
let mockPresentationRow: {
  team_number: number;
  status: string;
  window_open: boolean;
  opened_at: string | null;
  closed_at?: string | null;
} | null = null;
let mockTeamRow: { number: number; name: string } | null = null;
const mockInsertedPayloads: Array<Record<string, unknown>> = [];

vi.mock("next/headers", () => ({
  cookies: () => mockCookies(),
  headers: () => mockHeaders(),
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: () => mockGetSession(),
  requireTechSession: () => mockRequireTechSession(),
}));

vi.mock("@/lib/supabase/realtime", () => ({
  broadcastRealtimeEvent: (...args: unknown[]) => mockBroadcast(...args),
}));

vi.mock("@/lib/config/loader", () => ({
  getConfig: () => ({
    settings: {
      event_name: "HackIn9",
      modules: { points: true, evaluation: true },
    },
    evaluation: {
      enabled: true,
      scale: { min: 1, max: 5 },
      justification: { min_length: 10, max_length: 300 },
      ui_language: "en",
      one_submission_per_device_per_team: true,
      close_grace_seconds: mockCloseGraceSeconds,
    },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: () => ({
    from(table: string) {
      if (table === "presentations") {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          async maybeSingle() {
            return { data: mockPresentationRow, error: null };
          },
        };
      }
      if (table === "teams") {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          async maybeSingle() {
            return { data: mockTeamRow, error: null };
          },
        };
      }
      if (table === "evaluations") {
        return {
          async insert(payload: Record<string, unknown>) {
            mockInsertedPayloads.push(payload);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  }),
}));

describe("public anonymous evaluation routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInsertedPayloads.length = 0;
    mockCloseGraceSeconds = 10;
    mockPresentationRow = {
      team_number: 2,
      status: "current",
      window_open: true,
      opened_at: "2026-12-03T10:15:00.000Z",
      closed_at: null,
    };
    mockTeamRow = { number: 2, name: "Team Beta" };
  });

  it("refuses closed window, bad score, whitespace-only, and Unicode char-count violations", async () => {
    const { POST } = await import("@/app/api/evaluations/route");

    // 9 surrogate-pair emojis (UTF-16 .length === 18, Unicode chars === 9 < 10) -> must fail
    const nineUnicodeChars = "🎉".repeat(9);
    expect(countUnicodeCharacters(nineUnicodeChars)).toBe(9);

    const shortUnicodeRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 5,
          justification: nineUnicodeChars,
        }),
      }),
    );
    expect(shortUnicodeRes.status).toBe(400);

    // Whitespace only
    const wsRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 4,
          justification: "            ",
        }),
      }),
    );
    expect(wsRes.status).toBe(400);

    // Out of range score
    const badScoreRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 6,
          justification: "Great project presentation!",
        }),
      }),
    );
    expect(badScoreRes.status).toBe(400);

    // Above max Unicode length (301 Arabic letters)
    const tooLongArabic = "ش".repeat(301);
    const overBound = validateEvaluationSubmission(
      { teamNumber: 2, score: 4, justification: tooLongArabic },
      { scale: { min: 1, max: 5 }, justification: { min_length: 10, max_length: 300 } },
    );
    expect(overBound.ok).toBe(false);

    // Upcoming team -> 409
    mockPresentationRow = {
      team_number: 2,
      status: "upcoming",
      window_open: false,
      opened_at: null,
      closed_at: null,
    };
    const closedRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 4,
          justification: "Solid demo and architecture.",
        }),
      }),
    );
    expect(closedRes.status).toBe(409);

    // Grace period: accepted within 10s after finish with created_at = opened_at
    mockPresentationRow = {
      team_number: 2,
      status: "finished",
      window_open: false,
      opened_at: "2026-12-03T10:15:00.000Z",
      closed_at: new Date(Date.now() - 4_000).toISOString(),
    };
    const graceRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 4,
          justification: "Solid demo and architecture.",
        }),
      }),
    );
    expect(graceRes.status).toBe(201);
    expect(mockInsertedPayloads.at(-1)?.created_at).toBe(
      "2026-12-03T10:15:00.000Z",
    );

    // Expired grace period (15s > 10s) -> 409
    mockPresentationRow = {
      team_number: 2,
      status: "finished",
      window_open: false,
      opened_at: "2026-12-03T10:15:00.000Z",
      closed_at: new Date(Date.now() - 15_000).toISOString(),
    };
    const expiredRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 4,
          justification: "Solid demo and architecture.",
        }),
      }),
    );
    expect(expiredRes.status).toBe(409);

    // Disabled grace period (0s) -> 409 even 1s after finish
    mockCloseGraceSeconds = 0;
    mockPresentationRow = {
      team_number: 2,
      status: "finished",
      window_open: false,
      opened_at: "2026-12-03T10:15:00.000Z",
      closed_at: new Date(Date.now() - 1_000).toISOString(),
    };
    const disabledGraceRes = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          score: 4,
          justification: "Solid demo and architecture.",
        }),
      }),
    );
    expect(disabledGraceRes.status).toBe(409);
  });

  it("inserts ONLY allowed columns with created_at = opened_at and NEVER touches cookies/headers/session", async () => {
    const { POST } = await import("@/app/api/evaluations/route");
    const { GET: getCurrent } = await import("@/app/api/evaluations/current/route");

    const currentRes = await getCurrent();
    expect(currentRes.status).toBe(200);
    expect(await currentRes.json()).toEqual({
      state: "open",
      team: { number: 2, name: "Team Beta" },
    });

    const arabicJustification = "عرض رائع ومشروع متكامل جداً";
    const res = await POST(
      new Request("http://localhost/api/evaluations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "203.0.113.5",
          "User-Agent": "SensitiveBrowser/1.0",
          Cookie: "hackin_session=secret",
        },
        body: JSON.stringify({
          teamNumber: 2,
          score: 5,
          justification: `  ${arabicJustification}  `,
          deviceId: "should-be-ignored",
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(mockInsertedPayloads).toHaveLength(1);
    const inserted = mockInsertedPayloads[0];
    expect(Object.keys(inserted).sort()).toEqual([
      "created_at",
      "justification",
      "score",
      "team_number",
    ]);
    expect(inserted).toEqual({
      team_number: 2,
      score: 5,
      justification: arabicJustification,
      created_at: "2026-12-03T10:15:00.000Z",
    });

    // Empty broadcast (no identifying payload)
    expect(mockBroadcast).toHaveBeenCalledWith("evaluation_received");
    // Guaranteed zero session/cookie/header reads
    expect(mockCookies).not.toHaveBeenCalled();
    expect(mockHeaders).not.toHaveBeenCalled();
    expect(mockGetSession).not.toHaveBeenCalled();
  });
});

describe("presentation state machine & single-current enforcement", () => {
  function createFakePresTx() {
    const teams = [
      { number: 1, name: "Team Alpha" },
      { number: 2, name: "Team Beta" },
      { number: 3, name: "Team Gamma" },
    ];
    const slots = [
      { number: 1, start_time: "10:12", team_number: 2 },
      { number: 2, start_time: "10:00", team_number: 1 },
    ];
    const evalCounts = new Map<number, number>();
    const pres = new Map<
      number,
      {
        team_number: number;
        status: "upcoming" | "current" | "finished";
        window_open: boolean;
        extra_seconds: number;
        opened_at: string | null;
        closed_at: string | null;
      }
    >([[1, { team_number: 1, status: "upcoming", window_open: false, extra_seconds: 60, opened_at: null, closed_at: null }]]);

    const tx: TxClient = {
      async query<T>(text: string, values: unknown[] = []) {
        if (text.includes("FROM teams ORDER BY number ASC")) {
          return { rows: teams as T[], rowCount: teams.length };
        }
        if (text.includes("FROM teams WHERE number = $1")) {
          const found = teams.find((t) => t.number === values[0]);
          return { rows: (found ? [found] : []) as T[], rowCount: found ? 1 : 0 };
        }
        if (text.includes("FROM slots WHERE team_number IS NULL")) {
          return { rows: [] as T[], rowCount: 0 };
        }
        if (text.includes("FROM slots")) {
          return { rows: slots as T[], rowCount: slots.length };
        }
        if (text.includes("FROM evaluations") && text.includes("WHERE team_number = $1")) {
          const cnt = evalCounts.get(values[0] as number) ?? 0;
          return { rows: [{ eval_count: cnt }] as T[], rowCount: 1 };
        }
        if (text.includes("FROM evaluations") && text.includes("GROUP BY")) {
          const rows = Array.from(evalCounts.entries()).map(([team_number, eval_count]) => ({
            team_number,
            eval_count,
          }));
          return { rows: rows as T[], rowCount: rows.length };
        }
        if (text.includes("FROM presentations") && text.includes("WHERE status = 'current' AND team_number <> $1")) {
          const other = Array.from(pres.values()).find(
            (p) => p.status === "current" && p.team_number !== values[0],
          );
          return {
            rows: (other ? [{ team_number: other.team_number }] : []) as T[],
            rowCount: other ? 1 : 0,
          };
        }
        if (
          text.includes("FROM presentations") &&
          text.includes("WHERE status = 'current'") &&
          !text.includes("team_number <> $1")
        ) {
          const active = Array.from(pres.values()).find((p) => p.status === "current");
          return {
            rows: (active ? [{ team_number: active.team_number }] : []) as T[],
            rowCount: active ? 1 : 0,
          };
        }
        if (text.includes("FROM presentations") && text.includes("WHERE team_number = $1")) {
          const row = pres.get(values[0] as number);
          return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
        }
        if (text.includes("FROM presentations")) {
          const all = Array.from(pres.values());
          return { rows: all as T[], rowCount: all.length };
        }
        if (text.startsWith("INSERT INTO presentations")) {
          const teamNum = values[0] as number;
          const existing = pres.get(teamNum);
          pres.set(teamNum, {
            team_number: teamNum,
            status: "current",
            window_open: true,
            extra_seconds: existing?.extra_seconds ?? 0,
            opened_at: "2026-12-03T10:00:00Z",
            closed_at: null,
          });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (text.startsWith("UPDATE presentations")) {
          const teamNum = values[0] as number;
          const cur = pres.get(teamNum)!;
          if (text.includes("SET status = 'finished'")) {
            cur.status = "finished";
            cur.window_open = false;
            cur.closed_at = "2026-12-03T10:15:00Z";
          } else if (text.includes("SET status = 'upcoming'")) {
            cur.status = "upcoming";
            cur.window_open = false;
            cur.opened_at = null;
            cur.closed_at = null;
          } else if (text.includes("SET status = 'current'")) {
            cur.status = "current";
            cur.window_open = true;
            cur.opened_at = cur.opened_at ?? "2026-12-03T10:00:00Z";
            cur.closed_at = null;
          }
          return { rows: [] as T[], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL in test: ${text}`);
      },
    };
    return { tx, pres, evalCounts };
  }

  it("orders by slot start_time, auto-opens on start, enforces single-current, guards cancelStart, and handles reopen", async () => {
    const { tx, pres, evalCounts } = createFakePresTx();

    const overview = await loadPresentationsOverviewInTx(tx, 10);
    expect(overview.map((p) => p.teamNumber)).toEqual([1, 2, 3]);
    expect(overview.map((p) => p.position)).toEqual([1, 2, 3]);
    expect(overview[0].grantedTimeLabel).toBe("10 min + 1 min (11 min)");
    expect(overview[2].slotLabel).toBe("No slot");

    // Start sets current + window_open = true in one commit
    await startPresentationInTx(tx, 1);
    expect(pres.get(1)?.status).toBe("current");
    expect(pres.get(1)?.window_open).toBe(true);
    expect(pres.get(1)?.opened_at).toBeTruthy();

    // Refuses starting another team while Team 1 is current, naming Team 1
    await expect(startPresentationInTx(tx, 2)).rejects.toThrow(
      /1 · Team Alpha is currently presenting/i,
    );

    // Cancel start succeeds when 0 evaluations exist -> back to upcoming + closed
    await cancelStartInTx(tx, 1);
    expect(pres.get(1)?.status).toBe("upcoming");
    expect(pres.get(1)?.window_open).toBe(false);
    expect(pres.get(1)?.opened_at).toBeNull();

    // Re-start Team 1, simulate evaluation received -> cancelStart MUST refuse, finish works
    await startPresentationInTx(tx, 1);
    evalCounts.set(1, 1);
    await expect(cancelStartInTx(tx, 1)).rejects.toThrow(
      "Evaluations were already received for this team, use Finish instead.",
    );

    await finishPresentationInTx(tx, 1);
    expect(pres.get(1)?.status).toBe("finished");
    expect(pres.get(1)?.window_open).toBe(false);
    expect(pres.get(1)?.closed_at).toBeTruthy();

    // Refuses starting finished team directly
    await expect(startPresentationInTx(tx, 1)).rejects.toThrow(/Use Reopen/i);

    await startPresentationInTx(tx, 2);
    // Cannot reopen Team 1 while Team 2 is current
    await expect(reopenPresentationInTx(tx, 1)).rejects.toThrow(
      /currently presenting/i,
    );

    await finishPresentationInTx(tx, 2);
    const originalOpenedAt = pres.get(1)?.opened_at;
    await reopenPresentationInTx(tx, 1);
    expect(pres.get(1)?.status).toBe("current");
    expect(pres.get(1)?.window_open).toBe(true);
    expect(pres.get(1)?.opened_at).toBe(originalOpenedAt);

    // Unique index violation maps clearly
    const mapped = mapPgError({
      code: "23505",
      constraint: "uq_presentation_single_current",
    });
    expect(mapped.status).toBe(409);
    expect(mapped.message).toMatch(/already marked as currently presenting/i);
  });
});

describe("stats, exports, shuffle, and tech route access control", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts hidden scores in stats while omitting ids/timestamps in UTF-8 BOM CSV and JSON exports", () => {
    const stats = computeTeamEvaluationStats(
      [
        { score: 5, hidden: false },
        { score: 3, hidden: true },
      ],
      { min: 1, max: 5 },
    );
    expect(stats.totalCount).toBe(2);
    expect(stats.visibleCount).toBe(1);
    expect(stats.hiddenCount).toBe(1);
    expect(stats.averageScore).toBe(4);

    const rows = [
      {
        teamNumber: 1,
        teamName: "Team Alpha",
        score: 5,
        justification: "عرض ممتاز",
        hidden: false,
      },
      {
        teamNumber: 1,
        teamName: "Team Alpha",
        score: 2,
        justification: "Hidden comment, comma",
        hidden: true,
      },
    ];

    const csv = buildEvaluationsCsv(rows);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("team,score,justification,hidden");
    expect(csv).toContain('"Hidden comment, comma"');
    expect(csv).not.toContain("created_at");

    const parsedJson = JSON.parse(buildEvaluationsJson(rows)) as Array<
      Record<string, unknown>
    >;
    expect(parsedJson).toHaveLength(2);
    expect(Object.keys(parsedJson[0]).sort()).toEqual([
      "hidden",
      "justification",
      "score",
      "team",
    ]);
  });

  it("cryptoShuffle preserves every element once", () => {
    const source = [
      { id: "a", score: 5 },
      { id: "b", score: 4 },
      { id: "c", score: 3 },
      { id: "d", score: 2 },
    ];
    const shuffled = cryptoShuffle(source);
    expect(shuffled).toHaveLength(source.length);
    expect(shuffled.map((x) => x.id).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("refuses unauthenticated or team-role requests on every tech evaluation endpoint", async () => {
    mockRequireTechSession.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "Access denied." }, { status: 403 }),
    });

    const presRoute = await import("@/app/api/tech/presentations/route");
    const evalsRoute = await import("@/app/api/tech/evaluations/route");
    const presentRoute = await import("@/app/api/tech/evaluations/present/route");

    expect((await presRoute.GET()).status).toBe(403);
    expect(
      (
        await presRoute.POST(
          new Request("http://localhost/api/tech/presentations", {
            method: "POST",
            body: "{}",
          }),
        )
      ).status,
    ).toBe(403);
    expect((await evalsRoute.GET()).status).toBe(403);
    expect(
      (
        await evalsRoute.PATCH(
          new Request("http://localhost/api/tech/evaluations", {
            method: "PATCH",
            body: "{}",
          }),
        )
      ).status,
    ).toBe(403);
    expect((await presentRoute.GET()).status).toBe(403);
  });

  it("handles presentation order and anonymous evaluation statistics across 11 teams", async () => {
    const elevenTeams = Array.from({ length: 11 }, (_, idx) => ({
      number: idx + 1,
      name: `Team ${idx + 1}`,
    }));
    const elevenSlots = Array.from({ length: 11 }, (_, idx) => {
      const mins = 10 * 60 + idx * 12;
      const hh = String(Math.floor(mins / 60)).padStart(2, "0");
      const mm = String(mins % 60).padStart(2, "0");
      return {
        number: idx + 1,
        start_time: `${hh}:${mm}`,
        team_number: idx + 1,
      };
    });
    const evalCounts = new Map(elevenTeams.map((t) => [t.number, t.number]));
    const presRows = elevenTeams.map((t) => ({
      team_number: t.number,
      status: (t.number === 11 ? "current" : "upcoming") as
        | "upcoming"
        | "current"
        | "finished",
      window_open: t.number === 11,
      extra_seconds: 0,
      opened_at: null,
      closed_at: null,
    }));

    const tx: TxClient = {
      async query<T>(text: string) {
        if (text.includes("FROM teams")) {
          return { rows: elevenTeams as T[], rowCount: elevenTeams.length };
        }
        if (text.includes("FROM slots")) {
          return { rows: elevenSlots as T[], rowCount: elevenSlots.length };
        }
        if (text.includes("FROM presentations")) {
          return { rows: presRows as T[], rowCount: presRows.length };
        }
        if (text.includes("FROM evaluations")) {
          const rows = Array.from(evalCounts.entries()).map(
            ([team_number, eval_count]) => ({ team_number, eval_count }),
          );
          return { rows: rows as T[], rowCount: rows.length };
        }
        return { rows: [] as T[], rowCount: 0 };
      },
    };

    const overview = await loadPresentationsOverviewInTx(tx, 10);
    expect(overview).toHaveLength(11);
    expect(overview[10]).toMatchObject({
      position: 11,
      teamNumber: 11,
      slotNumber: 11,
      slotStartTime: "12:00",
      status: "current",
      windowOpen: true,
      evaluationCount: 11,
    });

    const stats = computeTeamEvaluationStats(
      [
        { score: 5, hidden: false },
        { score: 4, hidden: false },
        { score: 3, hidden: true },
      ],
      { min: 1, max: 5 },
    );
    expect(stats.totalCount).toBe(3);
    expect(stats.visibleCount).toBe(2);
    expect(stats.hiddenCount).toBe(1);
    expect(stats.averageScore).toBe(4);
  });

  it("formats granted presentation time consistently for every extra-time tier and across upgrade and cancellation", async () => {
    expect(formatGrantedTime(10, 0)).toBe("10 min");
    expect(formatGrantedTime(10, 30)).toBe("10 min + 30 s (10 min 30 s)");
    expect(formatGrantedTime(10, 60)).toBe("10 min + 1 min (11 min)");
    expect(formatGrantedTime(10, 90)).toBe("10 min + 1 min 30 s (11 min 30 s)");
    expect(formatGrantedTime(10, 120)).toBe("10 min + 2 min (12 min)");

    const teams = [
      { number: 1, name: "Team Alpha" },
      { number: 2, name: "Team Beta" },
      { number: 3, name: "Team Gamma" },
      { number: 4, name: "Team Delta" },
      { number: 5, name: "Team Echo" },
    ];
    const slots = teams.map((t) => ({
      number: t.number,
      start_time: `10:${String((t.number - 1) * 15).padStart(2, "0")}`,
      team_number: t.number,
    }));
    const tierSecondsByTeam = new Map<number, number>([
      [1, 0],
      [2, 30],
      [3, 60],
      [4, 90],
      [5, 120],
    ]);

    const tx: TxClient = {
      async query<T>(text: string) {
        if (text.includes("FROM teams")) {
          return { rows: teams as T[], rowCount: teams.length };
        }
        if (text.includes("FROM slots")) {
          return { rows: slots as T[], rowCount: slots.length };
        }
        if (text.includes("FROM presentations")) {
          return {
            rows: teams.map((t) => ({
              team_number: t.number,
              status: "upcoming" as const,
              window_open: false,
              extra_seconds: tierSecondsByTeam.get(t.number) ?? 0,
              opened_at: null,
              closed_at: null,
            })) as T[],
            rowCount: teams.length,
          };
        }
        if (text.includes("FROM evaluations")) {
          return { rows: [] as T[], rowCount: 0 };
        }
        return { rows: [] as T[], rowCount: 0 };
      },
    };

    const initialOverview = await loadPresentationsOverviewInTx(tx, 10);
    expect(initialOverview.map((r) => r.grantedTimeLabel)).toEqual([
      "10 min",
      "10 min + 30 s (10 min 30 s)",
      "10 min + 1 min (11 min)",
      "10 min + 1 min 30 s (11 min 30 s)",
      "10 min + 2 min (12 min)",
    ]);

    // Simulate upgrade (Team 1: 0 -> 30 -> 90) and cancellation back to 30
    tierSecondsByTeam.set(1, 30);
    expect((await loadPresentationsOverviewInTx(tx, 10))[0].grantedTimeLabel).toBe(
      "10 min + 30 s (10 min 30 s)",
    );

    tierSecondsByTeam.set(1, 90);
    expect((await loadPresentationsOverviewInTx(tx, 10))[0].grantedTimeLabel).toBe(
      "10 min + 1 min 30 s (11 min 30 s)",
    );

    tierSecondsByTeam.set(1, 30);
    expect((await loadPresentationsOverviewInTx(tx, 10))[0].grantedTimeLabel).toBe(
      "10 min + 30 s (10 min 30 s)",
    );
  });
});
