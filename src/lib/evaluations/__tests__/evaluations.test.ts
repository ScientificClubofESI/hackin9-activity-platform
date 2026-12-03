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
  closeEvaluationWindowInTx,
  finishPresentationInTx,
  loadPresentationsOverviewInTx,
  openEvaluationWindowInTx,
  reopenPresentationInTx,
  setCurrentPresentationInTx,
} from "../presentationsState";
import {
  computeTeamEvaluationStats,
  countUnicodeCharacters,
  validateEvaluationSubmission,
} from "../validation";

const mockRequireTechSession = vi.fn();
const mockGetSession = vi.fn();
const mockCookies = vi.fn();
const mockHeaders = vi.fn();
const mockBroadcast = vi.fn().mockResolvedValue(undefined);

let mockPresentationRow: {
  team_number: number;
  status: string;
  window_open: boolean;
  opened_at: string | null;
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
    mockPresentationRow = {
      team_number: 2,
      status: "current",
      window_open: true,
      opened_at: "2026-12-03T10:15:00.000Z",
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

    // Window closed -> 409
    mockPresentationRow = {
      team_number: 2,
      status: "current",
      window_open: false,
      opened_at: "2026-12-03T10:15:00.000Z",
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
        if (text.includes("FROM slots")) {
          return { rows: slots as T[], rowCount: slots.length };
        }
        if (text.includes("FROM evaluations") && text.includes("GROUP BY")) {
          return { rows: [] as T[], rowCount: 0 };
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
            window_open: false,
            extra_seconds: existing?.extra_seconds ?? 0,
            opened_at: existing?.opened_at ?? null,
            closed_at: existing?.closed_at ?? null,
          });
          return { rows: [] as T[], rowCount: 1 };
        }
        if (text.startsWith("UPDATE presentations")) {
          const teamNum = values[0] as number;
          const cur = pres.get(teamNum)!;
          if (text.includes("window_open = true")) {
            cur.window_open = true;
            cur.opened_at = cur.opened_at ?? "2026-12-03T10:00:00Z";
          } else if (text.includes("SET status = 'finished'")) {
            cur.status = "finished";
            cur.window_open = false;
            cur.closed_at = "2026-12-03T10:15:00Z";
          } else if (text.includes("SET status = 'current'")) {
            cur.status = "current";
            cur.window_open = false;
            cur.closed_at = null;
          } else if (text.includes("window_open = false")) {
            cur.window_open = false;
          }
          return { rows: [] as T[], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL in test: ${text}`);
      },
    };
    return { tx, pres };
  }

  it("orders by slot start_time with No slot last, enforces single-current, and handles reopen", async () => {
    const { tx, pres } = createFakePresTx();

    const overview = await loadPresentationsOverviewInTx(tx, 10);
    expect(overview.map((p) => p.teamNumber)).toEqual([1, 2, 3]);
    expect(overview[0].grantedTimeLabel).toBe("10 min + 1 min");
    expect(overview[2].slotLabel).toBe("No slot");

    await setCurrentPresentationInTx(tx, 1);
    await expect(setCurrentPresentationInTx(tx, 2)).rejects.toThrow(
      /currently presenting/i,
    );

    await openEvaluationWindowInTx(tx, 1);
    expect(pres.get(1)?.window_open).toBe(true);

    await closeEvaluationWindowInTx(tx, 1);
    expect(pres.get(1)?.window_open).toBe(false);

    await finishPresentationInTx(tx, 1);
    expect(pres.get(1)?.status).toBe("finished");

    await setCurrentPresentationInTx(tx, 2);
    // Cannot reopen team 1 while team 2 is current
    await expect(reopenPresentationInTx(tx, 1)).rejects.toThrow(
      /Finish it before reopening/i,
    );

    await finishPresentationInTx(tx, 2);
    await reopenPresentationInTx(tx, 1);
    expect(pres.get(1)?.status).toBe("current");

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
});
