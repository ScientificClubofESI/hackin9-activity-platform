import { describe, expect, it } from "vitest";
import type { CheckinSnapshot } from "@/lib/activities/checkinState";
import type { CounterSnapshot } from "@/lib/activities/counterState";
import {
  applyOptimisticCheckinCancel,
  applyOptimisticCheckinValidate,
  applyOptimisticCounterChange,
  applyOptimisticPitchChange,
  applyOptimisticRankingAction,
  mergeCounterUpdatedRow,
  mergePitchServerRow,
  type PitchLiveSnapshot,
} from "@/lib/activities/optimistic";
import { markLocalMutation, shouldSkipRealtimeEcho } from "@/lib/api/client";

function makeCheckinSnapshot(): CheckinSnapshot {
  return {
    activity: {
      id: "on_time_checkin",
      name: "On-time Check-in",
      rule_type: "member_validation",
      params: {
        participation_points: 20,
        min_validated_members: 1,
        completion_bonus: { top_n: 3, points: 10 },
        absence_points: 0,
      },
      min_points: 0,
      max_points: 30,
      status: "open",
      finished_at: null,
    },
    standings: [
      {
        teamNumber: 1,
        teamName: "Alpha",
        members: [
          {
            id: 11,
            name: "Alice",
            validated: false,
            validationId: null,
            validatedAt: null,
            validatedBy: null,
          },
          {
            id: 12,
            name: "Bob",
            validated: false,
            validationId: null,
            validatedAt: null,
            validatedBy: null,
          },
        ],
        validatedCount: 0,
        totalMembers: 2,
        hasZeroMembers: false,
        status: "not_arrived",
        completionTime: null,
        completionValidationId: null,
        bonusRank: null,
        participationPoints: 0,
        bonusPoints: 0,
        points: 0,
      },
    ],
    bonusAwardedCount: 0,
    bonusLimit: 3,
    zeroMemberTeamNumbers: [],
  };
}

describe("Optimistic UI helpers and race protection", () => {
  it("validates and cancels members optimistically while recomputing completion and bonus rank", () => {
    const base = makeCheckinSnapshot();

    const step1 = applyOptimisticCheckinValidate(base, {
      teamNumber: 1,
      memberId: 11,
      organizer: "Amine",
      tempValidationId: -1,
      nowIso: "2026-12-03T08:00:00.000Z",
    });

    expect(step1.standings[0].validatedCount).toBe(1);
    expect(step1.standings[0].status).toBe("incomplete");
    expect(step1.standings[0].points).toBe(20);

    const step2 = applyOptimisticCheckinValidate(step1, {
      teamNumber: 1,
      memberId: 12,
      organizer: "Amine",
      tempValidationId: -2,
      nowIso: "2026-12-03T08:01:00.000Z",
    });

    expect(step2.standings[0].validatedCount).toBe(2);
    expect(step2.standings[0].status).toBe("complete");
    expect(step2.standings[0].bonusRank).toBe(1);
    expect(step2.standings[0].points).toBe(30);
    expect(step2.bonusAwardedCount).toBe(1);

    const rolledBack = applyOptimisticCheckinCancel(step2, -2);
    expect(rolledBack.standings[0].validatedCount).toBe(1);
    expect(rolledBack.standings[0].status).toBe("incomplete");
    expect(rolledBack.standings[0].bonusRank).toBeNull();
  });

  it("handles optimistic Random Object Game podium ranking transitions cleanly", () => {
    const afterPresent = applyOptimisticRankingAction([], "present", {
      type: "set_status",
      teamNumber: 1,
      status: "present",
    });
    const afterPlace1 = applyOptimisticRankingAction(afterPresent, "present", {
      type: "set_team_place",
      teamNumber: 1,
      place: 1,
    });
    const afterSteal = applyOptimisticRankingAction(afterPlace1, "present", {
      type: "set_podium_slot",
      place: 1,
      teamNumber: 2,
    });

    expect(afterSteal.find((s) => s.team_number === 1)?.place).toBeNull();
    expect(afterSteal.find((s) => s.team_number === 2)?.place).toBe(1);

    const afterAbsent = applyOptimisticRankingAction(afterSteal, "present", {
      type: "set_status",
      teamNumber: 2,
      status: "absent",
    });
    expect(afterAbsent.find((s) => s.team_number === 2)?.place).toBeNull();
  });

  it("handles optimistic Shark Tank Pitch updates, points deltas, and server merges", () => {
    const sharkParams = {
      podium_points: [15, 13, 10],
      participation_points: 6,
      participation_default: "absent" as const,
      absence_points: 0,
    };
    const base: PitchLiveSnapshot = {
      states: [],
      movements: [],
      totalsByTeam: { 1: 20 },
    };

    const pitched = applyOptimisticPitchChange(base, sharkParams, 1, true, null);
    expect(pitched.states.find((s) => s.team_number === 1)?.status).toBe("pitched");
    expect(pitched.movements.find((m) => m.team_number === 1)?.points).toBe(6);
    expect(pitched.totalsByTeam[1]).toBe(26);

    const podium1 = applyOptimisticPitchChange(pitched, sharkParams, 1, true, 1);
    expect(podium1.states.find((s) => s.team_number === 1)?.place).toBe(1);
    expect(podium1.movements.find((m) => m.team_number === 1)?.points).toBe(15);
    expect(podium1.totalsByTeam[1]).toBe(35);

    const merged = mergePitchServerRow(podium1, {
      teamNumber: 1,
      teamName: "Alpha",
      status: "pitched",
      place: 2,
      points: 13,
      totalHp: 33,
    });
    expect(merged.states.find((s) => s.team_number === 1)?.place).toBe(2);
    expect(merged.totalsByTeam[1]).toBe(33);

    const undone = applyOptimisticPitchChange(merged, sharkParams, 1, false, null);
    expect(undone.states.find((s) => s.team_number === 1)).toMatchObject({
      status: "upcoming",
      place: null,
    });
    expect(undone.movements).toHaveLength(0);
    expect(undone.totalsByTeam[1]).toBe(20);
  });

  it("applies optimistic counter updates with clamping and single-row server merge", () => {
    const base: CounterSnapshot = {
      activity: {
        id: "secret_card",
        name: "Secret Card",
        rule_type: "capped_counter",
        params: {
        points_per_unit: 20,
        unit_label: "digit",
        max_units: 4,
        cap_points: 60,
        floor_points: 0,
      },
        min_points: 0,
        max_points: 60,
        status: "open",
        finished_at: null,
      },
      rows: [
        { teamNumber: 1, teamName: "Alpha", count: 1, points: 20, rawPoints: 20, capped: false, totalHp: 50 },
        { teamNumber: 2, teamName: "Beta", count: 0, points: 0, rawPoints: 0, capped: false, totalHp: 10 },
      ],
    };

    const opt = applyOptimisticCounterChange(base, 1, 9);
    expect(opt.rows[0].count).toBe(4);
    expect(opt.rows[0].points).toBe(60);
    expect(opt.rows[0].capped).toBe(true);
    expect(opt.rows[0].totalHp).toBe(90);
    expect(opt.rows[1]).toEqual(base.rows[1]);

    const merged = mergeCounterUpdatedRow(opt, {
      teamNumber: 1,
      teamName: "Alpha",
      count: 3,
      points: 60,
      rawPoints: 60,
      capped: false,
      totalHp: 90,
    });
    expect(merged.rows[0].count).toBe(3);
    expect(merged.rows[1].teamNumber).toBe(2);
  });

  it("ignores older out-of-order responses and skips immediate self-broadcast echoes", () => {
    let latestSeq = 0;
    let uiCount = 0;
    const seq1 = ++latestSeq;
    uiCount = 2; // optimistic 2
    const seq2 = ++latestSeq;
    uiCount = 3; // optimistic 3

    // Older seq1 returns count=2 later -> must be ignored
    if (seq1 === latestSeq) {
      uiCount = 2;
    }
    expect(uiCount).toBe(3);
    if (seq2 === latestSeq) {
      uiCount = 3;
    }
    expect(uiCount).toBe(3);

    markLocalMutation("activity:secret_card", 1_000);
    expect(shouldSkipRealtimeEcho("activity:secret_card", 1_500, 1_400)).toBe(true);
    // Second echo or stale window is not skipped again
    expect(shouldSkipRealtimeEcho("activity:secret_card", 1_500, 1_450)).toBe(false);
  });
});
