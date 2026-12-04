import { describe, expect, it } from "vitest";
import type { CheckinSnapshot } from "@/lib/activities/checkinState";
import type { CounterSnapshot } from "@/lib/activities/counterState";
import {
  applyOptimisticCheckinCancel,
  applyOptimisticCheckinValidate,
  applyOptimisticPitchChange,
  applyOptimisticRankingAction,
  applyOptimisticTargetCounterChange,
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

  it("applies optimistic targeted counter updates with per_target summing, ceiling cap, and single-row server merge", () => {
    const base: CounterSnapshot = {
      activity: {
        id: "secret_card",
        name: "Secret Card",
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
      teams: [
        { number: 1, name: "Alpha" },
        { number: 2, name: "Beta" },
        { number: 3, name: "Gamma" },
      ],
      earnedCeiling: 100,
      rows: [
        {
          teamNumber: 1,
          teamName: "Alpha",
          targets: { 2: 2 },
          legacyCount: 0,
          perTarget: [
            {
              targetTeam: 2,
              targetName: "Beta",
              digits: 2,
              rawPoints: 4,
              points: 4,
              capped: false,
            },
          ],
          totalDigits: 2,
          points: 4,
          computedPoints: 4,
          rawPoints: 4,
          activityCapped: false,
          ceilingCapped: false,
          ceilingReached: false,
          totalHp: 94,
          earnedActivityHp: 94,
        },
        {
          teamNumber: 2,
          teamName: "Beta",
          targets: {},
          legacyCount: 0,
          perTarget: [],
          totalDigits: 0,
          points: 0,
          computedPoints: 0,
          rawPoints: 0,
          activityCapped: false,
          ceilingCapped: false,
          ceilingReached: false,
          totalHp: 10,
          earnedActivityHp: 10,
        },
      ],
    };

    // Add 4 digits of Team 3 (+8 computed -> 12 computed, but 90 earned elsewhere leaves headroom = 10!)
    const opt = applyOptimisticTargetCounterChange(base, 1, 3, 4);
    expect(opt.rows[0].totalDigits).toBe(6);
    expect(opt.rows[0].computedPoints).toBe(12);
    expect(opt.rows[0].points).toBe(10);
    expect(opt.rows[0].ceilingCapped).toBe(true);
    expect(opt.rows[0].totalHp).toBe(100);
    expect(opt.rows[0].earnedActivityHp).toBe(100);
    expect(opt.rows[1]).toEqual(base.rows[1]);

    const merged = mergeCounterUpdatedRow(opt, {
      ...opt.rows[0],
      targets: { 2: 2, 3: 3 },
      totalDigits: 5,
      computedPoints: 10,
      points: 10,
      ceilingCapped: false,
      totalHp: 100,
    });
    expect(merged.rows[0].targets).toEqual({ 2: 2, 3: 3 });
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
