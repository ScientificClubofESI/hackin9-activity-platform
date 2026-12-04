import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { NEGATIVE_TOTAL_MESSAGE } from "@/lib/movements/errors";
import type { TxClient } from "@/lib/movements/cancellations";
import {
  applyRankingDraftMutation,
  formatOrdinalPlace,
  formatRankingStatusLabel,
  getEffectiveTeamStatus,
  isTeamParticipating,
  mutateRankingLiveInTx,
  setTeamPitchStateInTx,
  type ActivityTeamStateRecord,
} from "../rankingState";
import { formatPitchRankingScale } from "@/lib/rules/format";

interface FakeActivity {
  id: string;
  rule_type: string;
  status: "open" | "finished";
  params: {
    podium_points: number[];
    participation_points: number;
    participation_default: "present" | "absent";
    absence_points: number;
  };
}

interface FakeMovement {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase";
  activity_id: string | null;
  points: number;
  status: "active" | "cancelled";
  result: Record<string, unknown>;
  rule_snapshot: Record<string, unknown> | null;
  entered_by: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
  replaces_id: number | null;
}

function createFakeTx(initial?: {
  activity?: Partial<FakeActivity>;
  teams?: number[];
  states?: ActivityTeamStateRecord[];
  movements?: FakeMovement[];
  baseTotalByTeam?: Record<number, number>;
  rejectNegativeOnCancel?: boolean;
}): TxClient & {
  activity: FakeActivity;
  states: ActivityTeamStateRecord[];
  movements: FakeMovement[];
  nextId: number;
} {
  const activity: FakeActivity = {
    id: initial?.activity?.id ?? "shark_tank_pitch",
    rule_type: initial?.activity?.rule_type ?? "ranking",
    status: initial?.activity?.status ?? "open",
    params: initial?.activity?.params ?? {
      podium_points: [15, 13, 10],
      participation_points: 6,
      participation_default: "absent",
      absence_points: 0,
    },
  };
  const teams = new Set(initial?.teams ?? [1, 2, 3, 4]);
  const states: ActivityTeamStateRecord[] = [...(initial?.states ?? [])];
  const movements: FakeMovement[] = [...(initial?.movements ?? [])];
  const baseTotalByTeam = initial?.baseTotalByTeam ?? {};
  let nextId = movements.reduce((m, row) => Math.max(m, row.id), 0) + 1;

  const computeTeamTotal = (teamNum: number) =>
    (baseTotalByTeam[teamNum] ?? 0) +
    movements
      .filter((m) => m.team_number === teamNum && m.status === "active")
      .reduce((sum, m) => sum + m.points, 0);

  return {
    activity,
    states,
    movements,
    nextId,
    async query<T>(rawText: string, values: unknown[] = []) {
      const text = rawText.replace(/\s+/g, " ").trim();
      if (text.startsWith("WITH act AS")) {
        return {
          rows: [
            {
              activity: values[0] === activity.id ? activity : null,
              team_numbers: Array.from(teams),
              states,
            },
          ] as T[],
          rowCount: 1,
        };
      }
      if (text.includes("FROM activities")) {
        return {
          rows: (values[0] === activity.id ? [activity] : []) as T[],
          rowCount: values[0] === activity.id ? 1 : 0,
        };
      }
      if (text.includes("SELECT number, name FROM teams")) {
        const teamNum = Number(values[0]);
        return {
          rows: (teams.has(teamNum)
            ? [{ number: teamNum, name: `Team ${teamNum}` }]
            : []) as T[],
          rowCount: teams.has(teamNum) ? 1 : 0,
        };
      }
      if (text.includes("SELECT number FROM teams ORDER BY number ASC")) {
        const sorted = Array.from(teams)
          .sort((a, b) => a - b)
          .map((n) => ({ number: n }));
        return { rows: sorted as T[], rowCount: sorted.length };
      }
      if (text.includes("FROM teams")) {
        const teamNum = Number(values[0]);
        return {
          rows: (teams.has(teamNum) ? [{ number: teamNum }] : []) as T[],
          rowCount: teams.has(teamNum) ? 1 : 0,
        };
      }
      if (text.includes("SUM(points)")) {
        const teamNum = Number(values[0]);
        const excludeId = values[1] != null ? Number(values[1]) : null;
        const earned = movements
          .filter(
            (m) =>
              m.team_number === teamNum &&
              m.kind === "activity" &&
              m.status === "active" &&
              m.points > 0 &&
              (excludeId === null || m.id !== excludeId),
          )
          .reduce((sum, m) => sum + m.points, 0);
        return { rows: [{ earned }] as T[], rowCount: 1 };
      }
      if (
        text.includes("FROM point_movements") &&
        text.includes("status = 'active'") &&
        !text.includes("team_number = $2")
      ) {
        const actId = String(values[0]);
        const active = movements.filter(
          (m) =>
            m.activity_id === actId &&
            m.kind === "activity" &&
            m.status === "active",
        );
        return { rows: active as T[], rowCount: active.length };
      }
      if (
        text.includes("FROM point_movements") &&
        text.includes("status = 'active'")
      ) {
        const actId = String(values[0]);
        const teamNum = Number(values[1]);
        const active = movements.filter(
          (m) =>
            m.activity_id === actId &&
            m.team_number === teamNum &&
            m.kind === "activity" &&
            m.status === "active",
        );
        return { rows: active.slice(0, 1) as T[], rowCount: active.length > 0 ? 1 : 0 };
      }
      if (text.startsWith("UPDATE point_movements")) {
        const movId = Number(values[0]);
        const cancelledBy = String(values[1]);
        const row = movements.find((m) => m.id === movId && m.status === "active");
        if (row) {
          row.status = "cancelled";
          row.cancelled_by = cancelledBy;
          row.cancelled_at = new Date().toISOString();
          if (initial?.rejectNegativeOnCancel && computeTeamTotal(row.team_number) < 0) {
            throw Object.assign(
              new Error(`Total negatif interdit pour l'equipe ${row.team_number}`),
              { code: "23514", constraint: "trg_pm_non_negative" },
            );
          }
        }
        return { rows: [] as T[], rowCount: row ? 1 : 0 };
      }
      if (text.startsWith("INSERT INTO point_movements")) {
        const teamNum = Number(values[0]);
        const points = Number(values[1]);
        const actId = String(values[2]);
        const result = JSON.parse(String(values[3])) as Record<string, unknown>;
        const ruleSnapshot = JSON.parse(String(values[4])) as Record<string, unknown>;
        const enteredBy = String(values[5]);
        const replacesId = values.length >= 7 ? Number(values[6]) : null;
        if (
          movements.some(
            (m) =>
              m.activity_id === actId &&
              m.team_number === teamNum &&
              m.kind === "activity" &&
              m.status === "active",
          )
        ) {
          throw Object.assign(new Error("duplicate key uq_pm_one_per_activity"), {
            code: "23505",
            constraint: "uq_pm_one_per_activity",
          });
        }
        const newId = nextId++;
        movements.push({
          id: newId,
          team_number: teamNum,
          kind: "activity",
          activity_id: actId,
          points,
          status: "active",
          result,
          rule_snapshot: ruleSnapshot,
          entered_by: enteredBy,
          cancelled_by: null,
          cancelled_at: null,
          replaces_id: replacesId,
        });
        return { rows: [{ id: newId }] as T[], rowCount: 1 };
      }
      if (text.includes("SELECT team_number, total FROM team_totals")) {
        const rows = Array.from(teams)
          .sort((a, b) => a - b)
          .map((t) => ({ team_number: t, total: computeTeamTotal(t) }));
        return { rows: rows as T[], rowCount: rows.length };
      }
      if (text.includes("SELECT total FROM team_totals")) {
        const teamNum = Number(values[0]);
        return {
          rows: [{ total: computeTeamTotal(teamNum) }] as T[],
          rowCount: 1,
        };
      }
      if (text.includes("SELECT team_number, status") && text.includes("AND place = $2")) {
        const place = values[1] as number;
        const excludeTeam = values[2] as number;
        const found = states.find(
          (s) => s.place === place && s.team_number !== excludeTeam,
        );
        return {
          rows: (found
            ? [{ team_number: found.team_number, status: found.status }]
            : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("SELECT status FROM activity_team_state")) {
        const teamNum = values[1] as number;
        const found = states.find((s) => s.team_number === teamNum);
        return {
          rows: (found ? [{ status: found.status }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("SELECT status, place FROM activity_team_state")) {
        const teamNum = values[1] as number;
        const found = states.find((s) => s.team_number === teamNum);
        return {
          rows: (found ? [{ status: found.status, place: found.place }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("AND team_number <> $3")) {
        if (text.startsWith("SELECT team_number FROM activity_team_state")) {
          const place = values[1] as number;
          const excludeTeam = values[2] as number;
          const found = states.find(
            (s) => s.place === place && s.team_number !== excludeTeam,
          );
          return {
            rows: (found ? [{ team_number: found.team_number }] : []) as T[],
            rowCount: found ? 1 : 0,
          };
        }
        if (text.startsWith("UPDATE activity_team_state")) {
          const place = values[1] as number;
          const excludeTeam = values[2] as number;
          for (const s of states) {
            if (s.place === place && s.team_number !== excludeTeam) {
              s.place = null;
            }
          }
          return { rows: [] as T[], rowCount: 1 };
        }
      }
      if (text.startsWith("UPDATE activity_team_state")) {
        const place = values[1] as number;
        for (const s of states) {
          if (s.place === place) {
            s.place = null;
          }
        }
        return { rows: [] as T[], rowCount: 1 };
      }
      if (text.startsWith("INSERT INTO activity_team_state")) {
        const teamNum = Number(values[1]);
        const isLiteralPitched = text.includes("'pitched'");
        const status = isLiteralPitched
          ? "pitched"
          : (values[2] as string | null);
        const place = isLiteralPitched
          ? ((values[2] as number | null) ?? null)
          : values.length >= 4
            ? (values[3] as number | null)
            : null;
        const idx = states.findIndex((s) => s.team_number === teamNum);
        if (idx >= 0) {
          states[idx] = {
            ...states[idx],
            status,
            place:
              text.includes("place = EXCLUDED.place") || text.includes("place = NULL")
                ? place
                : states[idx].place,
          };
        } else {
          states.push({ team_number: teamNum, status, place, data: {} });
        }
        return { rows: [] as T[], rowCount: 1 };
      }
      if (text.includes("SELECT team_number, status, place, data")) {
        const sorted = [...states].sort((a, b) => a.team_number - b.team_number);
        return { rows: sorted as T[], rowCount: sorted.length };
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };
}

describe("rankingState helpers & live Shark Tank Pitch", () => {
  it("formats ordinal places, pitch scale without Absent, and reads legacy absent rows as upcoming", () => {
    expect(formatOrdinalPlace(1)).toBe("1st");
    expect(formatOrdinalPlace(2)).toBe("2nd");
    expect(formatOrdinalPlace(3)).toBe("3rd");
    expect(formatOrdinalPlace(4)).toBe("4th");

    expect(getEffectiveTeamStatus(null, "absent")).toBe("upcoming");
    expect(getEffectiveTeamStatus("absent", "absent")).toBe("upcoming");
    expect(getEffectiveTeamStatus(null, "present")).toBe("present");
    expect(isTeamParticipating("upcoming", "absent")).toBe(false);
    expect(isTeamParticipating("absent", "absent")).toBe(false);
    expect(isTeamParticipating("pitched", "absent")).toBe(true);
    expect(isTeamParticipating(null, "present")).toBe(true);
    expect(isTeamParticipating("absent", "present")).toBe(false);
    expect(formatRankingStatusLabel("pitched", "absent")).toBe("Pitched");
    expect(formatRankingStatusLabel("absent", "absent")).toBe("Upcoming");
    expect(formatRankingStatusLabel("absent", "present")).toBe("Absent");

    const scale = formatPitchRankingScale(
      {
        podium_points: [15, 13, 10],
        participation_points: 6,
        participation_default: "absent",
        absence_points: 0,
      },
      "HP",
    );
    expect(scale).toBe(
      "1st: 15 HP · 2nd: 13 HP · 3rd: 10 HP · Other teams that pitched: 6 HP · Teams that did not pitch: 0 HP",
    );
    expect(scale.toLowerCase()).not.toContain("absent");
  });

  it("handles live Shark Tank Pitch lifecycle (Pitched -> Place -> Change Place -> Undo -> Re-pitch) via replaces_id chains", async () => {
    const tx = createFakeTx({ baseTotalByTeam: { 1: 10 } });

    // 1. Mark pitched -> +6 HP, 1 active movement, team total 16
    const step1 = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      1,
      { pitched: true, place: null },
      "Hamza",
    );
    expect(step1.updatedRow).toEqual({
      teamNumber: 1,
      teamName: "Team 1",
      status: "pitched",
      place: null,
      points: 6,
      computedPoints: 6,
      capped: false,
      ceilingReached: false,
      totalHp: 16,
    });
    expect(tx.movements).toHaveLength(1);
    expect(tx.movements[0]).toMatchObject({
      id: 1,
      points: 6,
      status: "active",
      replaces_id: null,
      result: { status: "pitched", participated: true, place: null, tier: "participation" },
    });

    // 2. Same state again -> strict no-op (no movement touched)
    const noop = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      1,
      { pitched: true, place: null },
      "Hamza",
    );
    expect(noop.updatedRow.totalHp).toBe(16);
    expect(tx.movements).toHaveLength(1);

    // 3. Assign 1st place -> cancels id=1, inserts id=2 (+15 HP) with replaces_id=1
    const step2 = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      1,
      { pitched: true, place: 1 },
      "Hamza",
    );
    expect(step2.updatedRow).toMatchObject({
      status: "pitched",
      place: 1,
      points: 15,
      totalHp: 25,
    });
    expect(tx.movements.filter((m) => m.status === "active")).toHaveLength(1);
    expect(tx.movements[0]).toMatchObject({ id: 1, status: "cancelled", cancelled_by: "Hamza" });
    expect(tx.movements[1]).toMatchObject({ id: 2, status: "active", points: 15, replaces_id: 1 });

    // 4. Change place 1st -> 2nd -> cancels id=2, inserts id=3 (+13 HP) with replaces_id=2
    const step3 = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      1,
      { pitched: true, place: 2 },
      "Hamza",
    );
    expect(step3.updatedRow).toMatchObject({ place: 2, points: 13, totalHp: 23 });
    expect(tx.movements.filter((m) => m.status === "active")).toHaveLength(1);
    expect(tx.movements[2]).toMatchObject({ id: 3, status: "active", points: 13, replaces_id: 2 });

    // 5. Undo -> cancels id=3 WITHOUT inserting a new row and clears place
    const step4 = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      1,
      { pitched: false, place: null },
      "Hamza",
    );
    expect(step4.updatedRow).toMatchObject({
      status: "upcoming",
      place: null,
      points: 0,
      totalHp: 10,
    });
    expect(tx.movements).toHaveLength(3);
    expect(tx.movements.filter((m) => m.status === "active")).toHaveLength(0);
    expect(tx.states.find((s) => s.team_number === 1)).toMatchObject({
      status: "upcoming",
      place: null,
    });

    // 6. Another team can now claim freed 2nd place
    const team2Step = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      2,
      { pitched: true, place: 2 },
      "Hamza",
    );
    expect(team2Step.updatedRow).toMatchObject({ teamNumber: 2, place: 2, points: 13 });
  });

  it("refuses duplicate places across teams and refuses places for non-pitched teams", async () => {
    const tx = createFakeTx({
      states: [
        { team_number: 1, status: "pitched", place: 1, data: {} },
        { team_number: 2, status: "absent", place: 2, data: {} }, // legacy absent treated as upcoming
        { team_number: 3, status: "pitched", place: null, data: {} },
      ],
    });

    // Team 2 is legacy 'absent' -> upcoming -> cannot take place without pitched: true
    await expect(
      setTeamPitchStateInTx(
        tx,
        "shark_tank_pitch",
        2,
        { pitched: false, place: 2 },
        "Hamza",
      ),
    ).rejects.toThrow(/without being pitched/i);

    // Team 3 cannot steal 1st place held by Team 1 (names holder team)
    await expect(
      setTeamPitchStateInTx(
        tx,
        "shark_tank_pitch",
        3,
        { pitched: true, place: 1 },
        "Hamza",
      ),
    ).rejects.toThrow(/1st place is already assigned to 1 · Team 1/);

    // Team 3 CAN take 2nd place because legacy 'absent' Team 2 does not count as holding a place
    const ok = await setTeamPitchStateInTx(
      tx,
      "shark_tank_pitch",
      3,
      { pitched: true, place: 2 },
      "Hamza",
    );
    expect(ok.updatedRow).toMatchObject({ teamNumber: 3, place: 2, points: 13 });
  });

  it("maps deferred negative-total DB error on Undo when team spent points and blocks closed activities", async () => {
    const tx = createFakeTx({
      states: [{ team_number: 1, status: "pitched", place: null, data: {} }],
      movements: [
        {
          id: 1,
          team_number: 1,
          kind: "activity",
          activity_id: "shark_tank_pitch",
          points: 6,
          status: "active",
          result: { status: "pitched", participated: true, place: null },
          rule_snapshot: null,
          entered_by: "Hamza",
          cancelled_by: null,
          cancelled_at: null,
          replaces_id: null,
        },
      ],
      baseTotalByTeam: { 1: -4 },
      rejectNegativeOnCancel: true,
    });

    const { mapPgError } = await import("@/lib/movements/errors");
    await expect(
      setTeamPitchStateInTx(
        tx,
        "shark_tank_pitch",
        1,
        { pitched: false, place: null },
        "Hamza",
      ).catch((e) => {
        throw mapPgError(e);
      }),
    ).rejects.toMatchObject({
      code: "NEGATIVE_TOTAL",
      status: 409,
      message: NEGATIVE_TOTAL_MESSAGE,
    });

    const closedTx = createFakeTx({ activity: { status: "finished" } });
    await expect(
      setTeamPitchStateInTx(
        closedTx,
        "shark_tank_pitch",
        1,
        { pitched: true, place: null },
        "Hamza",
      ),
    ).rejects.toMatchObject({ code: "ACTIVITY_FINISHED", status: 409 });
  });

  it("supports Random Object Game draft podium flow unchanged while isolating pitch mode", async () => {
    const tx = createFakeTx({
      activity: {
        id: "random_object_game",
        params: {
          podium_points: [34, 24, 14],
          participation_points: 4,
          participation_default: "present",
          absence_points: 0,
        },
      },
      states: [{ team_number: 1, status: "present", place: 1, data: {} }],
    });

    const swapped = await applyRankingDraftMutation(tx, "random_object_game", {
      type: "set_podium_slot",
      place: 1,
      teamNumber: 2,
    });
    expect(swapped.states.find((s) => s.team_number === 1)?.place).toBeNull();
    expect(swapped.states.find((s) => s.team_number === 2)?.place).toBe(1);

    await expect(
      applyRankingDraftMutation(tx, "random_object_game", {
        type: "set_podium_slot",
        place: 2,
        teamNumber: 2,
      }),
    ).rejects.toThrow(/already holds 1st place/i);

    const closedRoTx = createFakeTx({
      activity: {
        id: "random_object_game",
        status: "finished",
        params: {
          podium_points: [34, 24, 14],
          participation_points: 4,
          participation_default: "present",
          absence_points: 0,
        },
      },
    });
    await expect(
      applyRankingDraftMutation(closedRoTx, "random_object_game", {
        type: "set_status",
        teamNumber: 1,
        status: "absent",
      }),
    ).rejects.toMatchObject({ code: "ACTIVITY_FINISHED", status: 409 });
  });

  it("writes live movements on every Random Object Game action, avoids duplicates, and respects earned ceiling", async () => {
    const tx = createFakeTx({
      activity: {
        id: "random_object_game",
        params: {
          podium_points: [34, 24, 14],
          participation_points: 4,
          participation_default: "present",
          absence_points: 0,
        },
      },
      teams: [1, 2, 3],
      movements: [
        {
          id: 90,
          team_number: 3,
          kind: "activity",
          activity_id: "other_activity",
          points: 98,
          status: "active",
          result: {},
          rule_snapshot: {},
          entered_by: "Hamza",
          cancelled_by: null,
          cancelled_at: null,
          replaces_id: null,
        },
      ],
    });

    // 1. Set 1st place -> Team 1 gets +34, Team 2 gets +4, Team 3 is capped at 2 HP (ceiling 100) while open
    const first = await mutateRankingLiveInTx(
      tx,
      "random_object_game",
      { type: "set_podium_slot", place: 1, teamNumber: 1 },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(first.teamTotals).toEqual([
      { team_number: 1, total: 34 },
      { team_number: 2, total: 4 },
      { team_number: 3, total: 100 },
    ]);
    expect(first.activeMovements).toHaveLength(3);

    // 2. Saving the identical podium slot again does NOT duplicate movements
    const countBeforeRepeat = tx.movements.length;
    await mutateRankingLiveInTx(
      tx,
      "random_object_game",
      { type: "set_podium_slot", place: 1, teamNumber: 1 },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(tx.movements).toHaveLength(countBeforeRepeat);

    // 3. Swapping 1st place from Team 1 to Team 2 updates both via replaces_id without churning Team 3
    const swapped = await mutateRankingLiveInTx(
      tx,
      "random_object_game",
      { type: "set_podium_slot", place: 1, teamNumber: 2 },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(swapped.teamTotals).toEqual([
      { team_number: 1, total: 4 },
      { team_number: 2, total: 34 },
      { team_number: 3, total: 100 },
    ]);
    const t3Movs = tx.movements.filter(
      (m) => m.activity_id === "random_object_game" && m.team_number === 3,
    );
    expect(t3Movs).toHaveLength(1);

    // 4. Marking Team 1 absent cancels its movement immediately without inserting a 0-point row
    const absent = await mutateRankingLiveInTx(
      tx,
      "random_object_game",
      { type: "set_status", teamNumber: 1, status: "absent" },
      "Hamza",
      { ceilingOverride: 100 },
    );
    expect(absent.teamTotals.find((t) => t.team_number === 1)?.total).toBe(0);
    expect(
      tx.movements.some(
        (m) =>
          m.activity_id === "random_object_game" &&
          m.team_number === 1 &&
          m.status === "active",
      ),
    ).toBe(false);
  });
});

describe("rankingService pitch routes, concurrency lock, broadcasts & closeRankingActivity", () => {
  const mockBroadcast = vi.fn();
  const mockRequireTech = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    mockBroadcast.mockReset();
    mockRequireTech.mockReset();
  });

  it("enforces activity lock under concurrent setTeamPitchState calls, broadcasts non-blocking, and keeps close-ranking free of movements", async () => {
    let lockChain = Promise.resolve();
    const sharedTx = createFakeTx({ teams: [1, 2, 3], baseTotalByTeam: { 1: 0, 2: 0 } });
    const withLock = async <R>(fn: (tx: TxClient) => Promise<R>): Promise<R> => {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise<void>((res) => {
        release = res;
      });
      await prev;
      try {
        return await fn(sharedTx);
      } finally {
        release();
      }
    };

    const mockFinishActivity = vi.fn(async (id: string) => ({
      id,
      status: "finished" as const,
      finished_at: "2026-12-04T01:00:00Z",
    }));

    vi.doMock("@/lib/auth/session", () => ({
      requireTechSession: () => mockRequireTech(),
    }));
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: (...args: unknown[]) => mockBroadcast(...args),
    }));
    vi.doMock("@/lib/activities/organizersCache", () => ({
      verifyOrganizerCached: async (name: string) => name.trim(),
    }));
    vi.doMock("@/lib/db/pg", () => ({
      withPgTransaction: withLock,
      withPgQuery: async (fn: (db: TxClient) => Promise<unknown>) => fn(sharedTx),
    }));
    vi.doMock("@/lib/movements", async () => {
      const actual = await vi.importActual<typeof import("@/lib/movements")>(
        "@/lib/movements",
      );
      return {
        ...actual,
        finishActivity: mockFinishActivity,
      };
    });

    const { setTeamPitchState, closeRankingActivity, commitRankingActivity } =
      await import("../rankingService");

    // Concurrent calls claiming 1st place for Team 1 and Team 2: only one succeeds, other is 409!
    const [r1, r2] = await Promise.allSettled([
      setTeamPitchState(
        "shark_tank_pitch",
        1,
        { pitched: true, place: 1 },
        "Hamza",
      ),
      setTeamPitchState(
        "shark_tank_pitch",
        2,
        { pitched: true, place: 1 },
        "Hamza",
      ),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(mockBroadcast).toHaveBeenCalledWith("ranking_updated", {
      activityId: "shark_tank_pitch",
      teamNumber: 1,
    });
    expect(mockBroadcast).toHaveBeenCalledWith("activity_state_updated", {
      activityId: "shark_tank_pitch",
      teamNumber: 1,
    });

    // commitRankingActivity refuses shark_tank_pitch
    await expect(
      commitRankingActivity("shark_tank_pitch", "Hamza"),
    ).rejects.toMatchObject({ status: 400 });

    // Close activity on Random Object Game only finishes activity without inserting movements
    const roMovCountBefore = sharedTx.movements.length;
    Object.assign(sharedTx.activity, {
      id: "random_object_game",
      rule_type: "ranking",
      status: "open",
      params: {
        podium_points: [34, 24, 14],
        participation_points: 4,
        participation_default: "present",
        absence_points: 0,
      },
    });
    const roClosed = await commitRankingActivity("random_object_game", "Hamza");
    expect(roClosed.activityId).toBe("random_object_game");
    expect(mockFinishActivity).toHaveBeenCalledWith("random_object_game");
    expect(sharedTx.movements).toHaveLength(roMovCountBefore);

    // closeRankingActivity only calls finishActivity (no new movements created)
    Object.assign(sharedTx.activity, {
      id: "shark_tank_pitch",
      rule_type: "ranking",
      status: "open",
      params: {
        podium_points: [15, 13, 10],
        participation_points: 6,
        participation_default: "absent",
        absence_points: 0,
      },
    });
    const movCountBefore = sharedTx.movements.length;
    const closed = await closeRankingActivity("shark_tank_pitch", "Hamza");
    expect(closed.activityId).toBe("shark_tank_pitch");
    expect(mockFinishActivity).toHaveBeenCalledWith("shark_tank_pitch");
    expect(sharedTx.movements).toHaveLength(movCountBefore);

    // Check POST /pitch-state auth + bigint id coercion
    mockRequireTech.mockResolvedValue({
      ok: true,
      session: { role: "tech", teamNumber: null },
    });
    const { POST } = await import(
      "@/app/api/tech/activities/[id]/pitch-state/route"
    );
    const res = await POST(
      new Request("http://localhost:3000/api/tech/activities/shark_tank_pitch/pitch-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizer: "Hamza",
          teamNumber: "3",
          pitched: true,
          place: null,
          seq: 4,
        }),
      }),
      { params: Promise.resolve({ id: "shark_tank_pitch" }) },
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.seq).toBe(4);
    expect(json.updatedRow).toMatchObject({
      teamNumber: 3,
      status: "pitched",
      points: 6,
    });
  });
});
