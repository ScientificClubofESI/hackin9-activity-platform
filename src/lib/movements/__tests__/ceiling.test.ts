import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import type { TxClient, TxQueryResult } from "@/lib/movements/cancellations";
import { applyEarnedCeilingInTx } from "@/lib/movements/ceiling";
import { setTeamPitchStateInTx } from "@/lib/activities/rankingState";
import { setTeamTargetDigitsInTx } from "@/lib/activities/counterState";

interface FakeMovement {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  activity_id: string | null;
  result: Record<string, unknown>;
  rule_snapshot: Record<string, unknown> | null;
  entered_by: string;
  replaces_id: number | null;
  status: "active" | "cancelled";
  cancelled_by: string | null;
  cancelled_at: string | null;
}

interface FakeActivity {
  id: string;
  name: string;
  rule_type: "ranking" | "capped_counter" | "letters_words_counter" | "checkin_combo";
  params: Record<string, unknown>;
  min_points: number;
  max_points: number;
  status: "open" | "finished";
  finished_at: string | null;
}

function createCeilingEnv(initialMovements: Partial<FakeMovement>[] = []) {
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Bravo" },
    { number: 3, name: "Team Charlie" },
  ];
  const activities: FakeActivity[] = [
    {
      id: "find_the_word",
      name: "Find the Word",
      rule_type: "letters_words_counter",
      params: { points_per_letter: 1, points_per_word: 2, floor_points: 0, cap_points: 20, absence_points: 0 },
      min_points: 0,
      max_points: 20,
      status: "open",
      finished_at: null,
    },
    {
      id: "shark_tank_pitch",
      name: "Shark Tank Pitch",
      rule_type: "ranking",
      params: {
        participation_points: 5,
        podium_points: [15, 10, 5],
        participation_default: "absent",
        absence_points: 0,
      },
      min_points: 0,
      max_points: 20,
      status: "open",
      finished_at: null,
    },
    {
      id: "secret_card_deduction",
      name: "Secret Card Deduction",
      rule_type: "capped_counter",
      params: {
        points_per_unit: 2,
        unit_label: "correct digit",
        max_units: 4,
        cap_scope: "per_target",
        cap_points: 8,
        floor_points: 0,
      },
      min_points: 0,
      max_points: 16,
      status: "open",
      finished_at: null,
    },
  ];

  const movements: FakeMovement[] = initialMovements.map((m, idx) => ({
    id: m.id ?? idx + 1,
    team_number: m.team_number ?? 1,
    kind: m.kind ?? "activity",
    points: m.points ?? 0,
    activity_id: m.activity_id ?? null,
    result: m.result ?? {},
    rule_snapshot: m.rule_snapshot ?? null,
    entered_by: m.entered_by ?? "Hamza",
    replaces_id: m.replaces_id ?? null,
    status: m.status ?? "active",
    cancelled_by: m.cancelled_by ?? null,
    cancelled_at: m.cancelled_at ?? null,
  }));

  const states: Array<{
    activity_id: string;
    team_number: number;
    status: string | null;
    place: number | null;
    data: unknown;
  }> = [];

  let nextId =
    movements.reduce((max, m) => Math.max(max, m.id), 0) + 1;

  function totalFor(teamNumber: number): number {
    return movements
      .filter((m) => m.team_number === teamNumber && m.status === "active")
      .reduce((acc, m) => acc + m.points, 0);
  }

  function earnedFor(teamNumber: number, excludeId: number | null = null): number {
    return movements
      .filter(
        (m) =>
          m.team_number === teamNumber &&
          m.kind === "activity" &&
          m.status === "active" &&
          m.points > 0 &&
          (excludeId === null || m.id !== excludeId),
      )
      .reduce((acc, m) => acc + m.points, 0);
  }

  async function runQuery<R extends Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<{ rows: R[] }> {
      const s = sql.replace(/\s+/g, " ").trim();

      if (s.includes("SELECT name FROM organizers ORDER BY name ASC")) {
        return { rows: [{ name: "Hamza" } as unknown as R] };
      }

      if (s.includes("FROM teams WHERE number = $1")) {
        const [teamNumber] = params as [number];
        return {
          rows: teams.filter((t) => t.number === teamNumber) as unknown as R[],
        };
      }

      if (s.includes("SELECT number, name FROM teams ORDER BY number ASC")) {
        return { rows: teams as unknown as R[] };
      }

      if (s.includes("FROM activities WHERE id = $1")) {
        const [id] = params as [string];
        const found = activities.find((a) => a.id === id);
        return { rows: found ? ([found] as unknown as R[]) : ([] as R[]) };
      }

      if (s.includes("COALESCE(SUM(points), 0)::integer AS earned FROM point_movements")) {
        const [teamNumber, excludeId] = params as [number, number | null | undefined];
        return {
          rows: [
            {
              earned: earnedFor(
                teamNumber,
                excludeId == null ? null : Number(excludeId),
              ),
            } as unknown as R,
          ],
        };
      }

      if (
        s.includes("FROM point_movements") &&
        s.includes("activity_id = $1") &&
        s.includes("team_number = $2") &&
        s.includes("status = 'active'")
      ) {
        const [activityId, teamNumber] = params as [string, number];
        const found = movements.filter(
          (m) =>
            m.activity_id === activityId &&
            m.team_number === teamNumber &&
            m.kind === "activity" &&
            m.status === "active",
        );
        return { rows: found.slice(0, 1) as unknown as R[] };
      }

      if (s.includes("FROM activity_team_state WHERE activity_id = $1 AND team_number = $2")) {
        const [activityId, teamNumber] = params as [string, number];
        const found = states.filter(
          (st) => st.activity_id === activityId && st.team_number === teamNumber,
        );
        return { rows: found.slice(0, 1) as unknown as R[] };
      }

      if (s.includes("FROM activity_team_state") && s.includes("place = $2")) {
        const [activityId, teamNumber, place] = params as [string, number, number];
        const holder = states.find(
          (st) =>
            st.activity_id === activityId &&
            st.place === place &&
            st.team_number !== teamNumber,
        );
        if (!holder) return { rows: [] as R[] };
        const t = teams.find((tm) => tm.number === holder.team_number);
        return {
          rows: [
            {
              team_number: holder.team_number,
              team_name: t?.name ?? "Unknown",
            } as unknown as R,
          ],
        };
      }

      if (s.startsWith("UPDATE point_movements SET status = 'cancelled'")) {
        const [movId, org] = params as [number, string];
        const row = movements.find((m) => m.id === movId && m.status === "active");
        if (row) {
          row.status = "cancelled";
          row.cancelled_by = org;
          row.cancelled_at = "2026-04-12T10:15:00Z";
        }
        return { rows: [] as R[] };
      }

      if (s.startsWith("INSERT INTO point_movements")) {
        const [
          teamNumber,
          points,
          activityId,
          resultJson,
          ruleSnapshotJson,
          enteredBy,
          replacesId,
        ] = params as [
          number,
          number,
          string,
          string,
          string,
          string,
          number | undefined,
        ];
        const inserted: FakeMovement = {
          id: nextId++,
          team_number: teamNumber,
          kind: "activity",
          points,
          activity_id: activityId,
          result: JSON.parse(resultJson) as Record<string, unknown>,
          rule_snapshot: JSON.parse(ruleSnapshotJson) as Record<string, unknown>,
          entered_by: enteredBy,
          replaces_id: replacesId ?? null,
          status: "active",
          cancelled_by: null,
          cancelled_at: null,
        };
        movements.push(inserted);
        return { rows: [{ id: inserted.id } as unknown as R] };
      }

      if (s.startsWith("INSERT INTO activity_team_state") && s.includes("place")) {
        const [activityId, teamNumber, status, place] = params as [
          string,
          number,
          string,
          number | null,
        ];
        const existing = states.find(
          (st) => st.activity_id === activityId && st.team_number === teamNumber,
        );
        if (existing) {
          existing.status = status;
          existing.place = place;
        } else {
          states.push({
            activity_id: activityId,
            team_number: teamNumber,
            status,
            place,
            data: {},
          });
        }
        return { rows: [] as R[] };
      }

      if (s.startsWith("INSERT INTO activity_team_state")) {
        const [activityId, teamNumber, status, dataJson] = params as [
          string,
          number,
          string,
          string,
        ];
        const data = JSON.parse(dataJson) as unknown;
        const existing = states.find(
          (st) => st.activity_id === activityId && st.team_number === teamNumber,
        );
        if (existing) {
          existing.status = status;
          existing.data = data;
        } else {
          states.push({
            activity_id: activityId,
            team_number: teamNumber,
            status,
            place: null,
            data,
          });
        }
        return { rows: [] as R[] };
      }

      if (s.includes("FROM team_totals WHERE team_number = $1")) {
        const [teamNumber] = params as [number];
        return { rows: [{ total: totalFor(teamNumber) } as unknown as R] };
      }

      throw new Error(`Unhandled SQL in ceiling env: ${s}`);
  }

  const tx: TxClient = {
    async query<T = Record<string, unknown>>(
      sql: string,
      params: unknown[] = [],
    ): Promise<TxQueryResult<T>> {
      const res = await runQuery<T & Record<string, unknown>>(sql, params);
      return { rows: res.rows, rowCount: res.rows.length };
    },
  };

  return { tx, movements, states, earnedFor, totalFor };
}

describe("activity earned-points ceiling (shared helper & all write paths)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("caps partial headroom, ignores non-activity / negative movements, and preserves replacements", async () => {
    const env = createCeilingEnv([
      // Counts toward earned (95)
      { id: 1, team_number: 1, kind: "activity", activity_id: "checkin_combo", points: 15 },
      { id: 2, team_number: 1, kind: "activity", activity_id: "find_the_word", points: 34 },
      { id: 3, team_number: 1, kind: "activity", activity_id: "random_object", points: 26 },
      { id: 4, team_number: 1, kind: "activity", activity_id: "shark_tank_pitch", points: 20 },
      // Ignored by ceiling: purchases, transfers, manual, negative activity adjustments, cancelled rows
      { id: 5, team_number: 1, kind: "slot_purchase", points: -25 },
      { id: 6, team_number: 1, kind: "time_purchase", points: -10 },
      { id: 7, team_number: 1, kind: "transfer", points: 15 },
      { id: 8, team_number: 1, kind: "manual", points: 30 },
      { id: 9, team_number: 1, kind: "activity", activity_id: "other", points: -5 },
      { id: 10, team_number: 1, kind: "activity", activity_id: "other", points: 50, status: "cancelled" },
    ]);

    const partial = await applyEarnedCeilingInTx(env.tx, {
      teamNumber: 1,
      computedPoints: 8,
      result: { digitsByTarget: { "2": 4 } },
      ceilingOverride: 100,
    });
    expect(partial.earnedExcludingCurrent).toBe(95);
    expect(partial.storedPoints).toBe(5);
    expect(partial.ceilingCapped).toBe(true);
    expect(partial.ceilingReached).toBe(false);

    // Excluding movement 4 (20 HP) drops earned to 75 -> 20 HP fits uncapped
    const excluded = await applyEarnedCeilingInTx(env.tx, {
      teamNumber: 1,
      computedPoints: 20,
      result: {},
      excludeMovementId: 4,
      ceilingOverride: 100,
    });
    expect(excluded.earnedExcludingCurrent).toBe(75);
    expect(excluded.storedPoints).toBe(20);
    expect(excluded.ceilingCapped).toBe(false);
    expect(excluded.ceilingReached).toBe(false);

    // At full 100 earned -> headroom = 0 -> storedPoints = 0, ceilingReached = true
    env.movements[0].points = 20; // now earned = 100
    const atCap = await applyEarnedCeilingInTx(env.tx, {
      teamNumber: 1,
      computedPoints: 8,
      result: { digitsByTarget: { "2": 4 } },
      ceilingOverride: 100,
    });
    expect(atCap.storedPoints).toBe(0);
    expect(atCap.ceilingCapped).toBe(true);
    expect(atCap.ceilingReached).toBe(true);
    expect(partial.result).toMatchObject({
      computedPoints: 8,
      capped: true,
      ceilingCapped: true,
      earnedCeiling: 100,
    });

    // Null ceiling disables enforcement completely
    const disabled = await applyEarnedCeilingInTx(env.tx, {
      teamNumber: 1,
      computedPoints: 50,
      result: {},
      ceilingOverride: null,
    });
    expect(disabled.storedPoints).toBe(50);
    expect(disabled.ceilingCapped).toBe(false);
  });

  it("enforces the ceiling cleanly inside createActivityMovements (Find the Word / Check-in / Random Object Game)", async () => {
    vi.resetModules();
    const env = createCeilingEnv([
      { id: 1, team_number: 1, kind: "activity", activity_id: "checkin_combo", points: 15 },
      { id: 2, team_number: 1, kind: "activity", activity_id: "random_object", points: 85 },
    ]);
    const broadcastMock = vi.fn().mockResolvedValue(undefined);

    vi.doMock("@/lib/db/pg", () => ({
      withPgTransaction: async <T>(fn: (client: TxClient) => Promise<T>) => fn(env.tx),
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
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: (...args: unknown[]) => broadcastMock(...args),
    }));

    const { createActivityMovements } = await import("@/lib/movements/service");

    // Team 1 is already at 100 earned -> stores no movement and returns capped metadata
    // Team 2 is at 0 -> receives full 12 HP
    const res = await createActivityMovements(
      "find_the_word",
      [
        { teamNumber: 1, points: 14, result: { letters: 6, words: 4 } },
        { teamNumber: 2, points: 12, result: { letters: 4, words: 4 } },
      ],
      "Hamza",
      { ceilingOverride: 100 },
    );

    expect(res.recorded[0]).toMatchObject({
      teamNumber: 1,
      movementId: null,
      points: 0,
      computedPoints: 14,
      capped: true,
      ceilingReached: true,
    });
    expect(res.recorded[1]).toMatchObject({
      teamNumber: 2,
      points: 12,
      computedPoints: 12,
      capped: false,
      ceilingReached: false,
    });
    expect(env.earnedFor(1)).toBe(100);
    expect(env.earnedFor(2)).toBe(12);

    vi.resetModules();
  });

  it("enforces the ceiling on Shark Tank Pitch and Secret Card Deduction, and frees headroom after cancellation", async () => {
    const env = createCeilingEnv([
      { id: 1, team_number: 1, kind: "activity", activity_id: "find_the_word", points: 92 },
    ]);

    // Shark Tank Pitch: Pitched (5 HP) + 1st place (15 HP) = 20 HP computed, but headroom = 8 HP
    const pitchRes = await setTeamPitchStateInTx(
      env.tx,
      "shark_tank_pitch",
      1,
      { pitched: true, place: 1 },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(pitchRes.updatedRow.computedPoints).toBe(15);
    expect(pitchRes.updatedRow.points).toBe(8);
    expect(pitchRes.updatedRow.capped).toBe(true);
    expect(pitchRes.updatedRow.ceilingReached).toBe(false);
    expect(env.earnedFor(1)).toBe(100);

    // Team 1 now has 0 headroom: scoring Secret Card Deduction stores 0 HP without inserting a movement
    const secretZero = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      2,
      3,
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(secretZero.updatedRow.computedPoints).toBe(6);
    expect(secretZero.updatedRow.points).toBe(0);
    expect(secretZero.updatedRow.ceilingCapped).toBe(true);
    expect(secretZero.updatedRow.ceilingReached).toBe(true);
    expect(
      env.movements.some(
        (m) => m.activity_id === "secret_card_deduction" && m.status === "active",
      ),
    ).toBe(false);

    // Cancelling an earlier movement (find_the_word = 92 HP -> cancelled) frees headroom;
    // existing Shark Tank capped movement stays at 8 HP (not retroactively inflated) while new saves use freed headroom!
    env.movements[0].status = "cancelled";
    expect(env.earnedFor(1)).toBe(8);

    const secretAfterCancel = await setTeamTargetDigitsInTx(
      env.tx,
      "secret_card_deduction",
      1,
      3,
      4,
      "Hamza",
      { ceilingOverride: 100 },
    );
    // Targets: Team 2 (3 digits = 6) + Team 3 (4 digits = 8) = 14 HP uncapped now
    expect(secretAfterCancel.updatedRow.points).toBe(14);
    expect(secretAfterCancel.updatedRow.ceilingCapped).toBe(false);
    expect(env.earnedFor(1)).toBe(22);
  });
});
