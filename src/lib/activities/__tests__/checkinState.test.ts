import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError, mapPgError } from "@/lib/movements/errors";
import {
  cancelCheckinValidationInTx,
  cancelCheckinValidationLiveInTx,
  loadCheckinSnapshot,
  validateCheckinMemberInTx,
  validateCheckinMemberLiveInTx,
} from "../checkinState";

interface FakeValidationRow {
  id: number;
  activity_id: string;
  team_number: number;
  member_id: number;
  validated_at: string;
  validated_by: string;
  cancelled: boolean;
}

function createFakeCheckinTx(options?: {
  status?: "open" | "finished";
  members?: Array<{ id: number; team_number: number; name: string }>;
  validations?: FakeValidationRow[];
  movements?: Array<{ team_number: number; points: number }>;
}): TxClient {
  const activity = {
    id: "on_time_checkin",
    name: "On-Time Check-in",
    rule_type: "member_validation" as const,
    params: {
      participation_points: 5,
      min_validated_members: 1,
      completion_bonus: { top_n: 3, points: 10 },
      absence_points: 0,
    },
    min_points: 0,
    max_points: 15,
    status: options?.status ?? ("open" as const),
    finished_at: options?.status === "finished" ? "2026-12-03T09:00:00Z" : null,
  };
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ];
  const members = options?.members ?? [
    { id: 11, team_number: 1, name: "Ali" },
    { id: 12, team_number: 1, name: "Sara" },
    { id: 21, team_number: 2, name: "Karim" },
  ];
  const validations: FakeValidationRow[] = [...(options?.validations ?? [])];
  const movements = options?.movements ?? [];
  let nextId = validations.reduce((acc, v) => Math.max(acc, v.id), 0) + 1;

  return {
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("FROM activities")) {
        return {
          rows: (values[0] === activity.id ? [activity] : []) as T[],
          rowCount: values[0] === activity.id ? 1 : 0,
        };
      }
      if (text.includes("FROM teams")) {
        return { rows: teams as T[], rowCount: teams.length };
      }
      if (text.includes("FROM members WHERE id = $1")) {
        const found = members.find((m) => m.id === values[0]);
        return {
          rows: (found ? [{ id: found.id, team_number: found.team_number }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("FROM members ORDER BY")) {
        return { rows: members as T[], rowCount: members.length };
      }
      if (text.includes("FROM checkin_validations") && text.includes("NOT cancelled")) {
        const active = validations.filter(
          (v) => v.activity_id === values[0] && !v.cancelled,
        );
        return { rows: active as T[], rowCount: active.length };
      }
      if (text.includes("INSERT INTO checkin_validations")) {
        const [activityId, teamNumber, memberId, validatedBy] = values as [
          string,
          number,
          number,
          string,
        ];
        const duplicate = validations.find(
          (v) =>
            v.activity_id === activityId &&
            v.member_id === memberId &&
            !v.cancelled,
        );
        if (duplicate) {
          throw {
            code: "23505",
            constraint: "uq_checkin_member_active",
            message: "duplicate key value violates unique constraint \"uq_checkin_member_active\"",
          };
        }
        const row: FakeValidationRow = {
          id: nextId++,
          activity_id: activityId,
          team_number: teamNumber,
          member_id: memberId,
          validated_at: `2026-12-03T08:0${nextId}:00Z`,
          validated_by: validatedBy,
          cancelled: false,
        };
        validations.push(row);
        return { rows: [row] as T[], rowCount: 1 };
      }
      if (text.startsWith("UPDATE checkin_validations")) {
        const [validationId, activityId] = values as [number, string];
        const target = validations.find(
          (v) =>
            v.id === validationId && v.activity_id === activityId && !v.cancelled,
        );
        if (!target) {
          return { rows: [] as T[], rowCount: 0 };
        }
        target.cancelled = true;
        return { rows: [{ id: target.id }] as T[], rowCount: 1 };
      }
      if (text.includes("SELECT id, cancelled") && text.includes("FROM checkin_validations")) {
        const [validationId, activityId] = values as [number, string];
        const found = validations.find(
          (v) => v.id === validationId && v.activity_id === activityId,
        );
        return {
          rows: (found ? [{ id: found.id, cancelled: found.cancelled }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("FROM point_movements")) {
        return { rows: movements as T[], rowCount: movements.length };
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };
}

describe("checkinState transactions", () => {
  it("validates members, computes standings, and maps duplicate active validation cleanly", async () => {
    const tx = createFakeCheckinTx();

    await validateCheckinMemberInTx(tx, "on_time_checkin", 1, 11, "Hamza");
    await validateCheckinMemberInTx(tx, "on_time_checkin", 1, 12, "Hamza");

    const snapshot = await loadCheckinSnapshot(tx, "on_time_checkin");
    expect(snapshot.bonusAwardedCount).toBe(1);
    expect(snapshot.standings[0]).toMatchObject({
      teamNumber: 1,
      status: "complete",
      bonusRank: 1,
      points: 15,
    });

    await expect(
      validateCheckinMemberInTx(tx, "on_time_checkin", 1, 11, "Hamza"),
    ).rejects.toMatchObject({
      code: "23505",
    });

    try {
      await validateCheckinMemberInTx(tx, "on_time_checkin", 1, 11, "Hamza");
    } catch (err) {
      const mapped = mapPgError(err);
      expect(mapped).toBeInstanceOf(MovementError);
      expect(mapped.code).toBe("DUPLICATE_MEMBER_VALIDATION");
      expect(mapped.status).toBe(409);
      expect(mapped.message).toMatch(/already been validated/i);
    }
  });

  it("cancels validations while open and rejects mutations when finished", async () => {
    const tx = createFakeCheckinTx();
    const v1 = await validateCheckinMemberInTx(tx, "on_time_checkin", 2, 21, "Hamza");
    await cancelCheckinValidationInTx(tx, "on_time_checkin", v1.id);

    const snapshot = await loadCheckinSnapshot(tx, "on_time_checkin");
    expect(snapshot.bonusAwardedCount).toBe(0);
    expect(snapshot.standings[1].status).toBe("not_arrived");

    await expect(
      cancelCheckinValidationInTx(tx, "on_time_checkin", v1.id),
    ).rejects.toMatchObject({ code: "ALREADY_CANCELLED", status: 409 });

    const finishedTx = createFakeCheckinTx({ status: "finished" });
    await expect(
      validateCheckinMemberInTx(finishedTx, "on_time_checkin", 1, 11, "Hamza"),
    ).rejects.toMatchObject({ code: "ACTIVITY_FINISHED", status: 409 });
  });

  it("flags teams configured with zero members", async () => {
    const tx = createFakeCheckinTx({
      members: [{ id: 11, team_number: 1, name: "Ali" }],
    });
    const snapshot = await loadCheckinSnapshot(tx, "on_time_checkin");
    expect(snapshot.zeroMemberTeamNumbers).toEqual([2]);
  });
});

function createLiveCheckinEnv(options?: {
  members?: Array<{ id: number; team_number: number; name: string }>;
  bonusTopN?: number;
  baseActivityEarnedByTeam?: Record<number, number>;
}) {
  const activity = {
    id: "on_time_checkin",
    name: "On-Time Check-in",
    rule_type: "member_validation" as const,
    params: {
      participation_points: 5,
      min_validated_members: 1,
      completion_bonus: { top_n: options?.bonusTopN ?? 1, points: 10 },
      absence_points: 0,
    },
    min_points: 0,
    max_points: 15,
    status: "open" as const,
    finished_at: null as string | null,
  };
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ];
  const members = options?.members ?? [
    { id: 11, team_number: 1, name: "Ali" },
    { id: 12, team_number: 1, name: "Sara" },
    { id: 21, team_number: 2, name: "Karim" },
  ];
  const validations: FakeValidationRow[] = [];
  const movements: Array<{
    id: number;
    team_number: number;
    kind: "activity";
    activity_id: string;
    points: number;
    status: "active" | "cancelled";
    result: Record<string, unknown>;
    rule_snapshot: Record<string, unknown>;
    entered_by: string;
    cancelled_by: string | null;
    cancelled_at: string | null;
    replaces_id: number | null;
  }> = [];
  const states: Array<{ team_number: number; status: string; data: unknown }> = [];

  for (const [tStr, pts] of Object.entries(options?.baseActivityEarnedByTeam ?? {})) {
    movements.push({
      id: movements.length + 1,
      team_number: Number(tStr),
      kind: "activity",
      activity_id: "other_activity",
      points: pts,
      status: "active",
      result: {},
      rule_snapshot: {},
      entered_by: "Hamza",
      cancelled_by: null,
      cancelled_at: null,
      replaces_id: null,
    });
  }

  let nextValId = 1;
  let nextMovId = movements.length + 1;

  const totalFor = (teamNum: number) =>
    movements
      .filter((m) => m.team_number === teamNum && m.status === "active")
      .reduce((acc, m) => acc + m.points, 0);

  const earnedFor = (teamNum: number, excludeId: number | null = null) =>
    movements
      .filter(
        (m) =>
          m.team_number === teamNum &&
          m.kind === "activity" &&
          m.status === "active" &&
          m.points > 0 &&
          (excludeId === null || m.id !== excludeId),
      )
      .reduce((acc, m) => acc + m.points, 0);

  const tx: TxClient = {
    async query<T>(raw: string, values: unknown[] = []) {
      const s = raw.replace(/\s+/g, " ").trim();
      if (s.includes("FROM activities WHERE id = $1")) {
        return {
          rows: (values[0] === activity.id ? [activity] : []) as T[],
          rowCount: values[0] === activity.id ? 1 : 0,
        };
      }
      if (s.includes("FROM teams ORDER BY number ASC")) {
        return { rows: teams as T[], rowCount: teams.length };
      }
      if (s.includes("FROM members WHERE id = $1")) {
        const found = members.find((m) => m.id === values[0]);
        return {
          rows: (found ? [{ id: found.id, team_number: found.team_number }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (s.includes("FROM members ORDER BY")) {
        return { rows: members as T[], rowCount: members.length };
      }
      if (s.includes("FROM checkin_validations") && s.includes("NOT cancelled")) {
        return {
          rows: validations.filter(
            (v) => v.activity_id === values[0] && !v.cancelled,
          ) as T[],
          rowCount: validations.length,
        };
      }
      if (s.includes("SELECT team_number FROM checkin_validations WHERE id = $1")) {
        const found = validations.find(
          (v) => v.id === values[0] && v.activity_id === values[1],
        );
        return {
          rows: (found ? [{ team_number: found.team_number }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (s.includes("INSERT INTO checkin_validations")) {
        const row: FakeValidationRow = {
          id: nextValId++,
          activity_id: String(values[0]),
          team_number: Number(values[1]),
          member_id: Number(values[2]),
          validated_at: `2026-12-03T08:0${nextValId}:00Z`,
          validated_by: String(values[3]),
          cancelled: false,
        };
        validations.push(row);
        return { rows: [row] as T[], rowCount: 1 };
      }
      if (s.startsWith("UPDATE checkin_validations")) {
        const target = validations.find(
          (v) =>
            v.id === values[0] && v.activity_id === values[1] && !v.cancelled,
        );
        if (!target) return { rows: [] as T[], rowCount: 0 };
        target.cancelled = true;
        return { rows: [{ id: target.id }] as T[], rowCount: 1 };
      }
      if (s.includes("COALESCE(SUM(points), 0)::integer AS earned FROM point_movements")) {
        const teamNum = Number(values[0]);
        const excludeId = values[1] == null ? null : Number(values[1]);
        return {
          rows: [{ earned: earnedFor(teamNum, excludeId) }] as T[],
          rowCount: 1,
        };
      }
      if (s.includes("FROM point_movements WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'")) {
        const active = movements.filter(
          (m) => m.activity_id === values[0] && m.status === "active",
        );
        return { rows: active as T[], rowCount: active.length };
      }
      if (s.includes("FROM activity_team_state WHERE activity_id = $1")) {
        return { rows: states as T[], rowCount: states.length };
      }
      if (s.startsWith("UPDATE point_movements SET status = 'cancelled'")) {
        const row = movements.find(
          (m) => m.id === Number(values[0]) && m.status === "active",
        );
        if (row) {
          row.status = "cancelled";
          row.cancelled_by = String(values[1]);
          row.cancelled_at = "2026-12-03T08:10:00Z";
        }
        return { rows: [] as T[], rowCount: row ? 1 : 0 };
      }
      if (s.startsWith("INSERT INTO point_movements")) {
        const inserted = {
          id: nextMovId++,
          team_number: Number(values[0]),
          kind: "activity" as const,
          points: Number(values[1]),
          activity_id: String(values[2]),
          result: JSON.parse(String(values[3])) as Record<string, unknown>,
          rule_snapshot: JSON.parse(String(values[4])) as Record<string, unknown>,
          entered_by: String(values[5]),
          cancelled_by: null,
          cancelled_at: null,
          replaces_id: values.length >= 7 ? Number(values[6]) : null,
          status: "active" as const,
        };
        movements.push(inserted);
        return { rows: [{ id: inserted.id }] as T[], rowCount: 1 };
      }
      if (s.startsWith("INSERT INTO activity_team_state")) {
        const teamNum = Number(values[1]);
        const status = String(values[2]);
        const data = JSON.parse(String(values[3])) as unknown;
        const idx = states.findIndex((st) => st.team_number === teamNum);
        if (idx >= 0) states[idx] = { team_number: teamNum, status, data };
        else states.push({ team_number: teamNum, status, data });
        return { rows: [] as T[], rowCount: 1 };
      }
      if (s.includes("FROM team_totals")) {
        const rows = teams.map((t) => ({
          team_number: t.number,
          total: totalFor(t.number),
        }));
        return { rows: rows as T[], rowCount: rows.length };
      }
      throw new Error(`Unexpected live check-in SQL: ${s}`);
    },
  };

  return { activity, movements, states, validations, tx, totalFor };
}

describe("live Check-in scoring, ceiling enforcement, and lock-only closure", () => {
  it("adds participation & completion bonus live into point_movements while open and updates shifted ranks on cancel", async () => {
    const env = createLiveCheckinEnv({ bonusTopN: 1 });

    // Validate 1st member of Team 1 -> immediate +5 HP movement while check-in is open
    const step1 = await validateCheckinMemberLiveInTx(
      env.tx,
      "on_time_checkin",
      1,
      11,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(step1.activity.status).toBe("open");
    expect(step1.standings[0]).toMatchObject({
      teamNumber: 1,
      status: "incomplete",
      points: 5,
      totalHp: 5,
    });
    expect(env.totalFor(1)).toBe(5);
    expect(env.movements.filter((m) => m.status === "active")).toHaveLength(1);

    // Validate 2nd member of Team 1 -> Team 1 completes 1st -> replaces +5 with +15 via replaces_id
    const step2 = await validateCheckinMemberLiveInTx(
      env.tx,
      "on_time_checkin",
      1,
      12,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(step2.standings[0]).toMatchObject({
      teamNumber: 1,
      status: "complete",
      bonusRank: 1,
      points: 15,
      totalHp: 15,
    });
    const t1Active = env.movements.filter(
      (m) => m.team_number === 1 && m.status === "active",
    );
    expect(t1Active).toHaveLength(1);
    expect(t1Active[0].replaces_id).toBe(1);

    // Validate Team 2 (1 member -> complete, bonusTopN = 1 so no bonus yet -> +5 HP)
    const step3 = await validateCheckinMemberLiveInTx(
      env.tx,
      "on_time_checkin",
      2,
      21,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(step3.standings[1]).toMatchObject({
      teamNumber: 2,
      status: "complete",
      bonusRank: null,
      points: 5,
      totalHp: 5,
    });

    // Cancel Team 1 member 2 -> Team 1 drops from 15 to 5 AND Team 2 automatically shifts to 1st bonus (5 -> 15)!
    const cancelled = await cancelCheckinValidationLiveInTx(
      env.tx,
      "on_time_checkin",
      2,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(cancelled.standings[0]).toMatchObject({
      teamNumber: 1,
      points: 5,
      totalHp: 5,
    });
    expect(cancelled.standings[1]).toMatchObject({
      teamNumber: 2,
      bonusRank: 1,
      points: 15,
      totalHp: 15,
    });

    // Cancel Team 1 last member -> Team 1 active movement cancelled cleanly with no 0-point insert
    await cancelCheckinValidationLiveInTx(
      env.tx,
      "on_time_checkin",
      1,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(env.totalFor(1)).toBe(0);
    expect(
      env.movements.some((m) => m.team_number === 1 && m.status === "active"),
    ).toBe(false);
  });

  it("enforces global earned ceiling on Check-in and keeps commitCheckinActivity lock-only with zero movement inserts", async () => {
    const cappedEnv = createLiveCheckinEnv({
      baseActivityEarnedByTeam: { 1: 96 },
    });

    const cappedRes = await validateCheckinMemberLiveInTx(
      cappedEnv.tx,
      "on_time_checkin",
      1,
      11,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(cappedRes.standings[0]).toMatchObject({
      teamNumber: 1,
      points: 4,
      computedPoints: 5,
      ceilingCapped: true,
      totalHp: 100,
    });

    // commitCheckinActivity only closes activity and never creates or duplicates movements
    vi.resetModules();
    vi.doMock("server-only", () => ({}));
    const mockCreateMovements = vi.fn();
    const mockFinishActivity = vi.fn(async (id: string) => ({
      id,
      status: "finished" as const,
      finished_at: "2026-12-03T09:00:00Z",
    }));
    const mockBroadcast = vi.fn().mockResolvedValue(undefined);

    vi.doMock("@/lib/db/pg", () => ({
      withPgQuery: async <T>(fn: (db: TxClient) => Promise<T>) =>
        fn({
          async query<R>() {
            return {
              rows: [
                {
                  activity: {
                    id: "on_time_checkin",
                    name: "On-Time Check-in",
                    rule_type: "member_validation",
                    params: {
                      participation_points: 5,
                      min_validated_members: 1,
                      completion_bonus: { top_n: 3, points: 10 },
                      absence_points: 0,
                    },
                    min_points: 0,
                    max_points: 15,
                    status: "open",
                    finished_at: null,
                  },
                  teams: [{ number: 1, name: "Team Alpha" }],
                  members: [{ id: 11, team_number: 1, name: "Ali" }],
                  validations: [
                    {
                      id: 1,
                      team_number: 1,
                      member_id: 11,
                      validated_at: "2026-12-03T08:00:00Z",
                      validated_by: "Hamza",
                      cancelled: false,
                    },
                  ],
                  movements: [{ team_number: 1, points: 15 }],
                  states: [],
                  totals: [{ team_number: 1, total: 15 }],
                } as unknown as R,
              ],
              rowCount: 1,
            };
          },
        }),
      withPgTransaction: vi.fn(),
    }));
    vi.doMock("@/lib/activities/organizersCache", () => ({
      verifyOrganizerCached: async (name: string) => name.trim(),
    }));
    vi.doMock("@/lib/cache/serverCache", () => ({
      ShortTtlCache: class {
        get() {
          return undefined;
        }
        set() {}
      },
      invalidateScoreCaches: vi.fn(),
    }));
    vi.doMock("@/lib/movements", async () => {
      const actual = await vi.importActual<typeof import("@/lib/movements")>(
        "@/lib/movements",
      );
      return {
        ...actual,
        createActivityMovements: mockCreateMovements,
        finishActivity: mockFinishActivity,
        getConfiguredEarnedCeiling: () => 100,
      };
    });
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: (...args: unknown[]) => mockBroadcast(...args),
    }));

    const { commitCheckinActivity } = await import("../checkinService");
    const closed = await commitCheckinActivity("on_time_checkin", "Hamza");
    expect(closed.activityId).toBe("on_time_checkin");
    expect(mockFinishActivity).toHaveBeenCalledWith("on_time_checkin");
    expect(mockCreateMovements).not.toHaveBeenCalled();

    // UI assertions for CheckinView
    vi.doMock("next/link", () => ({
      default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) =>
        React.createElement("a", { href, ...props }, children),
    }));
    vi.doMock("@/components/tech/OrganizerContext", () => ({
      useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn() }),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => ({ state: "live" as const }),
    }));

    const { CheckinView } = await import("@/components/activity/CheckinView");
    const html = renderToStaticMarkup(
      React.createElement(CheckinView, {
        currencyShort: "HP",
        initialSnapshot: cappedRes,
      }),
    );
    expect(html).toContain(
      "Points are added to the team total as soon as a member is validated or cancelled.",
    );
    expect(html).toContain(">Points<");
    expect(html).toContain(">Team total<");
    expect(html).toContain("Close activity");
    expect(html).not.toContain("Finish check-in");

    vi.resetModules();
  });
});
