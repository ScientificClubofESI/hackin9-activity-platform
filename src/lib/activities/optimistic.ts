import type { CheckinSnapshot } from "@/lib/activities/checkinState";
import {
  computeCounterScoreWithLegacy,
  type CounterSnapshot,
  type CounterTeamRow,
} from "@/lib/activities/counterState";
import {
  getEffectiveTeamStatus,
  isTeamParticipating,
  type ActivityTeamStateRecord,
  type PitchTeamRow,
  type RankingDraftAction,
} from "@/lib/activities/rankingState";
import {
  computeCappedCounter,
  computeCheckinStandings,
  computeRanking,
  type CheckinValidationRecord,
  type RankingParams,
} from "@/lib/rules";

export function applyOptimisticCheckinValidate(
  snapshot: CheckinSnapshot,
  params: {
    teamNumber: number;
    memberId: number;
    organizer: string;
    tempValidationId?: number;
    nowIso?: string;
  },
): CheckinSnapshot {
  const existingValidations: CheckinValidationRecord[] = [];
  const teams = snapshot.standings.map((s) => ({
    number: s.teamNumber,
    name: s.teamName,
    members: s.members.map((m) => ({ id: m.id, name: m.name })),
  }));

  for (const team of snapshot.standings) {
    for (const member of team.members) {
      if (
        member.validated &&
        member.validationId !== null &&
        member.validatedAt
      ) {
        existingValidations.push({
          id: member.validationId,
          team_number: team.teamNumber,
          member_id: member.id,
          validated_at: member.validatedAt,
          validated_by: member.validatedBy ?? params.organizer,
          cancelled: false,
        });
      }
    }
  }

  if (
    existingValidations.some(
      (v) => v.member_id === params.memberId && !v.cancelled,
    )
  ) {
    return snapshot;
  }

  existingValidations.push({
    id: params.tempValidationId ?? -Date.now(),
    team_number: params.teamNumber,
    member_id: params.memberId,
    validated_at: params.nowIso ?? new Date().toISOString(),
    validated_by: params.organizer,
    cancelled: false,
  });

  const standings = computeCheckinStandings(
    teams,
    existingValidations,
    snapshot.activity.params,
  );

  return {
    ...snapshot,
    standings,
    bonusAwardedCount: standings.filter((s) => s.bonusRank !== null).length,
    zeroMemberTeamNumbers: standings
      .filter((s) => s.hasZeroMembers)
      .map((s) => s.teamNumber),
  };
}

export function applyOptimisticCheckinCancel(
  snapshot: CheckinSnapshot,
  validationId: number,
): CheckinSnapshot {
  const remainingValidations: CheckinValidationRecord[] = [];
  const teams = snapshot.standings.map((s) => ({
    number: s.teamNumber,
    name: s.teamName,
    members: s.members.map((m) => ({ id: m.id, name: m.name })),
  }));

  for (const team of snapshot.standings) {
    for (const member of team.members) {
      if (
        member.validated &&
        member.validationId !== null &&
        member.validationId !== validationId &&
        member.validatedAt
      ) {
        remainingValidations.push({
          id: member.validationId,
          team_number: team.teamNumber,
          member_id: member.id,
          validated_at: member.validatedAt,
          validated_by: member.validatedBy ?? "",
          cancelled: false,
        });
      }
    }
  }

  const standings = computeCheckinStandings(
    teams,
    remainingValidations,
    snapshot.activity.params,
  );

  return {
    ...snapshot,
    standings,
    bonusAwardedCount: standings.filter((s) => s.bonusRank !== null).length,
    zeroMemberTeamNumbers: standings
      .filter((s) => s.hasZeroMembers)
      .map((s) => s.teamNumber),
  };
}

export function applyOptimisticRankingAction(
  prevStates: ActivityTeamStateRecord[],
  participationDefault: RankingParams["participation_default"],
  action: RankingDraftAction,
): ActivityTeamStateRecord[] {
  const next = prevStates.map((s) => ({ ...s }));
  const upsert = (
    teamNumber: number,
    status: string | null,
    place: number | null,
  ) => {
    const idx = next.findIndex((s) => s.team_number === teamNumber);
    if (idx >= 0) {
      next[idx] = { ...next[idx], status, place };
    } else {
      next.push({ team_number: teamNumber, status, place, data: {} });
    }
  };

  if (action.type === "set_status") {
    const existing = next.find((s) => s.team_number === action.teamNumber);
    const participating = isTeamParticipating(
      action.status,
      participationDefault,
    );
    upsert(
      action.teamNumber,
      action.status,
      participating ? (existing?.place ?? null) : null,
    );
    return next;
  }

  if (action.type === "set_team_place") {
    for (const item of next) {
      if (item.place === action.place && item.team_number !== action.teamNumber) {
        item.place = null;
      }
    }
    const existing = next.find((s) => s.team_number === action.teamNumber);
    const effective = getEffectiveTeamStatus(
      existing?.status,
      participationDefault,
    );
    upsert(action.teamNumber, effective, action.place);
    return next;
  }

  if (action.type === "mark_all_present") {
    for (const item of next) {
      item.status = "present";
    }
    return next;
  }

  for (const item of next) {
    if (item.place === action.place && item.team_number !== action.teamNumber) {
      item.place = null;
    }
  }
  if (action.teamNumber !== null) {
    const existing = next.find((s) => s.team_number === action.teamNumber);
    const effective = getEffectiveTeamStatus(
      existing?.status,
      participationDefault,
    );
    upsert(action.teamNumber, effective, action.place);
  }
  return next;
}

export function applyOptimisticTargetCounterChange(
  snapshot: CounterSnapshot,
  teamNumber: number,
  targetTeam: number | null,
  nextCount: number,
): CounterSnapshot {
  const params = snapshot.activity.params;
  const clampedCount = Math.max(0, Math.min(params.max_units, nextCount));
  const teamNamesByNumber = new Map(
    snapshot.teams.map((t) => [t.number, t.name]),
  );

  return {
    ...snapshot,
    rows: snapshot.rows.map((row): CounterTeamRow => {
      if (row.teamNumber !== teamNumber) return row;

      const nextTargets: Record<number, number> = { ...row.targets };
      let nextLegacyCount = row.legacyCount;
      if (targetTeam === null) {
        nextLegacyCount = Math.min(row.legacyCount, clampedCount);
      } else if (clampedCount === 0) {
        delete nextTargets[targetTeam];
      } else {
        nextTargets[targetTeam] = clampedCount;
      }

      const scored = computeCounterScoreWithLegacy(
        params,
        teamNumber,
        nextTargets,
        nextLegacyCount,
      );
      const earnedWithoutThis = Math.max(0, row.earnedActivityHp - row.points);
      const headroom =
        snapshot.earnedCeiling !== null
          ? Math.max(0, snapshot.earnedCeiling - earnedWithoutThis)
          : scored.points;
      const nextPoints =
        snapshot.earnedCeiling !== null
          ? Math.min(scored.points, headroom)
          : scored.points;
      const delta = nextPoints - row.points;
      const ceilingCapped =
        snapshot.earnedCeiling !== null && nextPoints < scored.points;
      const ceilingReached = ceilingCapped && nextPoints === 0;

      return {
        ...row,
        targets: nextTargets,
        legacyCount: nextLegacyCount,
        perTarget: scored.perTarget.map((e) => ({
          ...e,
          targetName:
            teamNamesByNumber.get(e.targetTeam) ?? `Team ${e.targetTeam}`,
        })),
        totalDigits: scored.totalDigits,
        points: nextPoints,
        computedPoints: scored.points,
        rawPoints: scored.rawPoints,
        activityCapped: scored.activityCapped,
        ceilingCapped,
        ceilingReached,
        totalHp: row.totalHp + delta,
        earnedActivityHp: earnedWithoutThis + nextPoints,
      };
    }),
  };
}

export function applyOptimisticSimpleCounterChange(
  snapshot: CounterSnapshot,
  teamNumber: number,
  nextCount: number,
): CounterSnapshot {
  const params = snapshot.activity.params;
  const clampedCount = Math.max(0, Math.min(params.max_units, nextCount));

  return {
    ...snapshot,
    rows: snapshot.rows.map((row): CounterTeamRow => {
      if (row.teamNumber !== teamNumber) return row;

      const computed = computeCappedCounter(params, { count: clampedCount });
      const rawPoints = clampedCount * params.points_per_unit;
      const earnedWithoutThis = Math.max(0, row.earnedActivityHp - row.points);
      const headroom =
        snapshot.earnedCeiling !== null
          ? Math.max(0, snapshot.earnedCeiling - earnedWithoutThis)
          : computed.value;
      const nextPoints =
        snapshot.earnedCeiling !== null
          ? Math.min(computed.value, headroom)
          : computed.value;
      const delta = nextPoints - row.points;
      const ceilingCapped =
        snapshot.earnedCeiling !== null && nextPoints < computed.value;
      const ceilingReached = ceilingCapped && nextPoints === 0;

      return {
        ...row,
        targets: {},
        legacyCount: 0,
        simpleCount: clampedCount,
        perTarget: [],
        totalDigits: clampedCount,
        points: nextPoints,
        computedPoints: computed.value,
        rawPoints,
        activityCapped: rawPoints > params.cap_points,
        ceilingCapped,
        ceilingReached,
        totalHp: row.totalHp + delta,
        earnedActivityHp: earnedWithoutThis + nextPoints,
      };
    }),
  };
}

export function mergeCounterUpdatedRow(
  snapshot: CounterSnapshot,
  updatedRow: CounterTeamRow,
): CounterSnapshot {
  return {
    ...snapshot,
    rows: snapshot.rows.map((row) =>
      row.teamNumber === updatedRow.teamNumber ? updatedRow : row,
    ),
  };
}

export interface PitchLiveSnapshot {
  states: ActivityTeamStateRecord[];
  movements: Array<{ team_number: number; points: number; entered_by?: string }>;
  totalsByTeam: Record<number, number>;
}

/**
 * Optimistically applies a live Shark Tank Pitch toggle or place selection
 * for a single team, updating status, place, live movement points, and team total.
 */
export function applyOptimisticPitchChange(
  snapshot: PitchLiveSnapshot,
  params: RankingParams,
  teamNumber: number,
  pitched: boolean,
  place: number | null,
): PitchLiveSnapshot {
  const normalizedPlace = pitched ? place : null;
  const computed = computeRanking(params, {
    participated: pitched,
    place: normalizedPlace,
  });
  const nextPoints = pitched ? computed.value : 0;

  const existingMov = snapshot.movements.find(
    (m) => m.team_number === teamNumber,
  );
  const existingState = snapshot.states.find(
    (s) => s.team_number === teamNumber,
  );
  const prevPoints = existingMov
    ? existingMov.points
    : isTeamParticipating(existingState?.status, "absent")
      ? computeRanking(params, {
          participated: true,
          place: existingState?.place ?? null,
        }).value
      : 0;
  const delta = nextPoints - prevPoints;

  const nextStates = snapshot.states.filter(
    (s) => s.team_number !== teamNumber,
  );
  nextStates.push({
    team_number: teamNumber,
    status: pitched ? "pitched" : "upcoming",
    place: normalizedPlace,
    data: existingState?.data ?? {},
  });

  const nextMovements = snapshot.movements.filter(
    (m) => m.team_number !== teamNumber,
  );
  if (nextPoints > 0) {
    nextMovements.push({
      team_number: teamNumber,
      points: nextPoints,
      entered_by: existingMov?.entered_by,
    });
  }

  const prevTotal = snapshot.totalsByTeam[teamNumber] ?? prevPoints;
  return {
    states: nextStates,
    movements: nextMovements,
    totalsByTeam: {
      ...snapshot.totalsByTeam,
      [teamNumber]: prevTotal + delta,
    },
  };
}

/**
 * Merges a confirmed server row for a single team returned by POST /pitch-state.
 */
export function mergePitchServerRow(
  snapshot: PitchLiveSnapshot,
  updatedRow: PitchTeamRow,
): PitchLiveSnapshot {
  const nextStates = snapshot.states.filter(
    (s) => s.team_number !== updatedRow.teamNumber,
  );
  nextStates.push({
    team_number: updatedRow.teamNumber,
    status: updatedRow.status,
    place: updatedRow.place,
    data: {},
  });

  const nextMovements = snapshot.movements.filter(
    (m) => m.team_number !== updatedRow.teamNumber,
  );
  if (updatedRow.points > 0) {
    nextMovements.push({
      team_number: updatedRow.teamNumber,
      points: updatedRow.points,
    });
  }

  return {
    states: nextStates,
    movements: nextMovements,
    totalsByTeam: {
      ...snapshot.totalsByTeam,
      [updatedRow.teamNumber]: updatedRow.totalHp,
    },
  };
}
