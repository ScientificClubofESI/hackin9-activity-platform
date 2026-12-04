import { existsSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UI_TEXT } from "@/lib/i18n";
import type { TxClient } from "@/lib/movements/cancellations";

vi.mock("server-only", () => ({}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/components/tech/OrganizerContext", () => ({
  useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn() }),
}));

vi.mock("@/lib/supabase/realtimeClient", () => ({
  useRealtimeChannel: () => ({ state: "live" as const }),
}));

const PARAMS = {
  points_per_letter: 1,
  points_per_word: 3,
  floor_points: 5,
  cap_points: 20,
  absence_points: 0,
};

describe("Find the Word live-only behavior & deleted finish flow", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("renders FindTheWordView with Open status, live info note, Save per team, and zero Finish activity UI", async () => {
    const { FindTheWordView } = await import(
      "@/components/tech/FindTheWordView"
    );

    const html = renderToStaticMarkup(
      React.createElement(FindTheWordView, {
        currencyShort: "HP",
        activity: {
          id: "find_the_word",
          name: "Find the Word",
          min_points: 0,
          max_points: 20,
          status: "open",
          params: PARAMS,
        },
        teams: [
          { number: 1, name: "Team Alpha" },
          { number: 2, name: "Team Beta" },
        ],
        initialMovements: [
          {
            id: 10,
            team_number: 1,
            points: 11,
            result: {
              lettersCount: 5,
              validWordsCount: 2,
              words: [{ text: "CODE", valid: true }],
              detailText: "5 letters + 2 valid words × 3 = 11 points",
            },
            entered_by: "Hamza",
            created_at: "2026-12-03T10:00:00Z",
          },
        ],
      }),
    );

    expect(html).toContain("Open");
    expect(html).toContain("1/2 teams recorded");
    expect(html).toContain(UI_TEXT.tech.activities.findTheWordLiveNote);
    expect(html).not.toContain("Finish activity");
    expect(html).not.toContain("Confirm finish");

    // Recorded row expanded content includes Corrections link while staying live/open
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      return {
        ...actual,
        useState: <T>(initial: T) => [initial, vi.fn()],
        useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
        useMemo: <T>(factory: () => T) => factory(),
      };
    });
    vi.resetModules();
    const { FindTheWordView: MockedFindTheWordView } = await import(
      "@/components/tech/FindTheWordView"
    );
    const { TeamActivityTable } = await import(
      "@/components/activity/TeamActivityTable"
    );
    const tree = MockedFindTheWordView({
      currencyShort: "HP",
      activity: {
        id: "find_the_word",
        name: "Find the Word",
        min_points: 0,
        max_points: 20,
        status: "open",
        params: PARAMS,
      },
      teams: [
        { number: 1, name: "Team Alpha" },
        { number: 2, name: "Team Beta" },
      ],
      initialMovements: [
        {
          id: 10,
          team_number: 1,
          points: 11,
          result: {
            lettersCount: 5,
            validWordsCount: 2,
            words: [{ text: "CODE", valid: true }],
            detailText: "5 letters + 2 valid words × 3 = 11 points",
          },
          entered_by: "Hamza",
          created_at: "2026-12-03T10:00:00Z",
        },
      ],
    });
    const findTable = (node: unknown): { props?: { renderExpandedRow?: (r: unknown) => React.ReactElement } } | undefined => {
      if (!node || typeof node !== "object") return undefined;
      if (Array.isArray(node)) {
        for (const item of node) {
          const hit = findTable(item);
          if (hit) return hit;
        }
        return undefined;
      }
      const el = node as { type?: unknown; props?: { children?: unknown; renderExpandedRow?: (r: unknown) => React.ReactElement } };
      if (el.type === TeamActivityTable) return el;
      return findTable(el.props?.children);
    };
    const tableEl = findTable(tree);
    expect(tableEl?.props?.renderExpandedRow).toBeTypeOf("function");
    const expandedHtml = renderToStaticMarkup(
      tableEl!.props!.renderExpandedRow!({
        teamNumber: 1,
        teamName: "Team Alpha",
        recorded: true,
        lettersCount: 5,
        validWordsCount: 2,
        points: 11,
        words: [{ text: "CODE", valid: true }],
        detailText: "5 letters + 2 valid words × 3 = 11 points",
        enteredBy: "Hamza",
      }),
    );
    expect(expandedHtml).toContain("/tech/corrections");
    expect(expandedHtml).toContain("Open Corrections");
    vi.doUnmock("react");
  });

  it("has deleted the obsolete /api/tech/activities/[id]/finish route while keeping other activity finish routes", () => {
    expect(
      existsSync(
        path.resolve(
          process.cwd(),
          "src/app/api/tech/activities/[id]/finish/route.ts",
        ),
      ),
    ).toBe(false);
    expect(
      existsSync(
        path.resolve(
          process.cwd(),
          "src/app/api/tech/activities/[id]/finish-ranking/route.ts",
        ),
      ),
    ).toBe(true);
    expect(
      existsSync(
        path.resolve(
          process.cwd(),
          "src/app/api/tech/activities/[id]/checkin/finish/route.ts",
        ),
      ),
    ).toBe(true);
    expect(
      existsSync(
        path.resolve(
          process.cwd(),
          "src/app/api/tech/activities/[id]/finish-counter/route.ts",
        ),
      ),
    ).toBe(true);
  });

  it("saves Find the Word via POST with floor/cap/valid words, broadcasts events, blocks duplicate saves, and ignores activity status", async () => {
    let activityStatus: "open" | "finished" = "open";
    const insertedMovements: Array<{
      id: number;
      team_number: number;
      points: number;
      activity_id: string;
      status: string;
      result: Record<string, unknown>;
      rule_snapshot: Record<string, unknown>;
    }> = [];
    const mockBroadcast = vi.fn(async () => undefined);

    const fakeDb: TxClient = {
      async query<T>(sql: string, values: unknown[] = []) {
        if (sql.includes("SELECT name FROM organizers")) {
          return { rows: [{ name: "Hamza" }] as T[], rowCount: 1 };
        }
        if (sql.includes("FROM activities")) {
          return {
            rows: [
              {
                id: "find_the_word",
                rule_type: "letters_words_counter",
                params: PARAMS,
                status: activityStatus,
              },
            ] as T[],
            rowCount: 1,
          };
        }
        if (sql.includes("FROM teams")) {
          return { rows: [{ number: Number(values[0]) }] as T[], rowCount: 1 };
        }
        if (sql.includes("SUM(points)")) {
          const teamNum = Number(values[0]);
          const earned = insertedMovements
            .filter(
              (m) =>
                m.team_number === teamNum &&
                m.status === "active" &&
                m.points > 0,
            )
            .reduce((s, m) => s + m.points, 0);
          return { rows: [{ earned }] as T[], rowCount: 1 };
        }
        if (
          sql.includes("FROM point_movements") &&
          sql.includes("status = 'active'")
        ) {
          const actId = String(values[0]);
          const teamNum = Number(values[1]);
          const found = insertedMovements.filter(
            (m) =>
              m.activity_id === actId &&
              m.team_number === teamNum &&
              m.status === "active",
          );
          return { rows: found as T[], rowCount: found.length };
        }
        if (sql.startsWith("INSERT INTO point_movements")) {
          const id = insertedMovements.length + 1;
          insertedMovements.push({
            id,
            team_number: Number(values[0]),
            points: Number(values[1]),
            activity_id: String(values[2]),
            status: "active",
            result: JSON.parse(String(values[3])) as Record<string, unknown>,
            rule_snapshot: JSON.parse(String(values[4])) as Record<
              string,
              unknown
            >,
          });
          return { rows: [{ id }] as T[], rowCount: 1 };
        }
        if (sql.startsWith("INSERT INTO activity_team_state")) {
          return { rows: [] as T[], rowCount: 1 };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    vi.doMock("@/lib/auth/session", () => ({
      requireTechSession: async () => ({
        ok: true,
        session: { role: "tech", teamNumber: null },
      }),
    }));
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: mockBroadcast,
    }));
    vi.doMock("@/lib/db/pg", () => ({
      withPgTransaction: async <R>(fn: (tx: TxClient) => Promise<R>) => fn(fakeDb),
      withPgQuery: async <R>(fn: (tx: TxClient) => Promise<R>) => fn(fakeDb),
    }));
    vi.doMock("@/lib/supabase/server", () => ({
      getSupabaseAdminClient: () => ({
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "find_the_word",
                  rule_type: "letters_words_counter",
                  params: PARAMS,
                },
                error: null,
              }),
            }),
          }),
        }),
      }),
    }));

    const { POST } = await import("@/app/api/tech/activities/[id]/route");
    const { finishActivity } = await import("@/lib/movements");

    // 1. Valid save while status is 'open' (2 letters + 1 valid word + 1 invalid word -> raw 5, floor 5)
    const res1 = await POST(
      new Request("http://localhost:3000/api/tech/activities/find_the_word", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 1,
          organizer: "Hamza",
          lettersCount: 1,
          words: [
            { text: "AI", valid: true },
            { text: "NOPE", valid: false },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "find_the_word" }) },
    );
    expect(res1.status).toBe(201);
    const body1 = await res1.json();
    expect(body1.points).toBe(5); // floor applied (1 + 3 = 4 -> 5)
    expect(activityStatus).toBe("open");
    expect(insertedMovements).toHaveLength(1);
    expect(insertedMovements[0].rule_snapshot).toMatchObject({
      rule_type: "letters_words_counter",
    });
    expect(mockBroadcast).toHaveBeenCalledWith("ranking_updated", {
      activityId: "find_the_word",
    });
    expect(mockBroadcast).toHaveBeenCalledWith("activity_state_updated", {
      activityId: "find_the_word",
    });

    // 2. Saving same team twice is refused with 409
    const dupRes = await POST(
      new Request("http://localhost:3000/api/tech/activities/find_the_word", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 1,
          organizer: "Hamza",
          lettersCount: 3,
          words: [{ text: "WIN", valid: true }],
        }),
      }),
      { params: Promise.resolve({ id: "find_the_word" }) },
    );
    expect(dupRes.status).toBe(409);

    // 3. Even if DB row were marked 'finished', Find the Word still allows saving another team (capped at 20)
    activityStatus = "finished";
    const res2 = await POST(
      new Request("http://localhost:3000/api/tech/activities/find_the_word", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 2,
          organizer: "Hamza",
          lettersCount: 10,
          words: [
            { text: "A", valid: true },
            { text: "B", valid: true },
            { text: "C", valid: true },
            { text: "D", valid: true },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "find_the_word" }) },
    );
    expect(res2.status).toBe(201);
    const body2 = await res2.json();
    expect(body2.points).toBe(20); // capped at 20

    // 4. App never allows finishActivity to finish find_the_word
    await expect(finishActivity("find_the_word")).rejects.toMatchObject({
      status: 400,
    });
  });
});
