import { toSafeInt } from "@/lib/validation/ids";
import type {
  MemberValidationInput,
  MemberValidationParams,
  RuleBounds,
  RuleComputationResult,
} from "./types";

function assertNonNegativeInt(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative integer.`);
  }
}

export function computeMemberValidation(
  params: MemberValidationParams,
  input: MemberValidationInput,
): RuleComputationResult {
  assertNonNegativeInt(input.validatedCount, "validatedCount");
  if (!Number.isInteger(input.totalMembers) || input.totalMembers < 1) {
    throw new Error("totalMembers must be an integer >= 1.");
  }
  if (input.validatedCount > input.totalMembers) {
    throw new Error("validatedCount cannot exceed totalMembers.");
  }
  if (
    input.completionRank !== undefined &&
    input.completionRank !== null &&
    (!Number.isInteger(input.completionRank) || input.completionRank < 1)
  ) {
    throw new Error("completionRank must be a positive integer or null.");
  }

  const participated = input.validatedCount >= params.min_validated_members;
  if (!participated) {
    return {
      value: params.absence_points,
      detail: {
        status: "absent",
        validatedCount: input.validatedCount,
        totalMembers: input.totalMembers,
        participationPoints: 0,
        bonusPoints: 0,
        completionRank: null,
      },
    };
  }

  const isComplete = input.validatedCount === input.totalMembers;
  const qualifiesForBonus =
    isComplete &&
    input.completionRank != null &&
    input.completionRank <= params.completion_bonus.top_n;

  const bonusPoints = qualifiesForBonus ? params.completion_bonus.points : 0;
  const value = params.participation_points + bonusPoints;

  return {
    value,
    detail: {
      status: isComplete ? "complete" : "partial",
      validatedCount: input.validatedCount,
      totalMembers: input.totalMembers,
      participationPoints: params.participation_points,
      bonusPoints,
      completionRank: qualifiesForBonus ? input.completionRank : null,
    },
  };
}

export function boundsMemberValidation(
  params: MemberValidationParams,
): RuleBounds {
  return {
    min_points: Math.min(params.absence_points, params.participation_points),
    max_points: params.participation_points + params.completion_bonus.points,
  };
}

export interface CheckinMemberInput {
  id: number;
  name: string;
}

export interface CheckinTeamInput {
  number: number;
  name: string;
  members: CheckinMemberInput[];
}

export interface CheckinValidationRecord {
  id: number;
  team_number: number;
  member_id: number;
  validated_at: string;
  validated_by: string;
  cancelled?: boolean;
}

export type CheckinTeamStatus = "not_arrived" | "incomplete" | "complete";

export interface CheckinMemberState {
  id: number;
  name: string;
  validated: boolean;
  validationId: number | null;
  validatedAt: string | null;
  validatedBy: string | null;
}

export interface CheckinTeamStanding {
  teamNumber: number;
  teamName: string;
  validatedCount: number;
  totalMembers: number;
  hasZeroMembers: boolean;
  status: CheckinTeamStatus;
  completionTime: string | null;
  completionValidationId: number | null;
  bonusRank: number | null;
  participationPoints: number;
  bonusPoints: number;
  points: number;
  computedPoints?: number;
  ceilingCapped?: boolean;
  ceilingReached?: boolean;
  totalHp?: number;
  members: CheckinMemberState[];
}

function compareValidationOrder(
  aTime: string,
  aId: number,
  bTime: string,
  bId: number,
): number {
  const aMs = Date.parse(aTime);
  const bMs = Date.parse(bTime);
  const safeAMs = Number.isFinite(aMs) ? aMs : 0;
  const safeBMs = Number.isFinite(bMs) ? bMs : 0;
  if (safeAMs !== safeBMs) {
    return safeAMs - safeBMs;
  }
  return aId - bId;
}

/**
 * Pure standings calculation for member_validation activities (On-Time Check-in).
 * Derives team status, completion time, top-N bonus rank (tie-broken by validation id),
 * and points directly from active validations and activity config params.
 */
export function computeCheckinStandings(
  teams: CheckinTeamInput[],
  validations: CheckinValidationRecord[],
  params: MemberValidationParams,
): CheckinTeamStanding[] {
  const activeByMemberKey = new Map<string, CheckinValidationRecord>();

  for (const v of validations) {
    if (v.cancelled) continue;
    const normalizedValidation: CheckinValidationRecord = {
      ...v,
      id: toSafeInt(v.id),
      team_number: toSafeInt(v.team_number),
      member_id: toSafeInt(v.member_id),
    };
    const key = `${normalizedValidation.team_number}:${normalizedValidation.member_id}`;
    const existing = activeByMemberKey.get(key);
    if (
      !existing ||
      compareValidationOrder(
        normalizedValidation.validated_at,
        normalizedValidation.id,
        existing.validated_at,
        existing.id,
      ) < 0
    ) {
      activeByMemberKey.set(key, normalizedValidation);
    }
  }

  interface ProvisionalTeam {
    teamNumber: number;
    teamName: string;
    totalMembers: number;
    hasZeroMembers: boolean;
    validatedCount: number;
    status: CheckinTeamStatus;
    completionTime: string | null;
    completionValidationId: number | null;
    members: CheckinMemberState[];
  }

  const provisional: ProvisionalTeam[] = teams.map((team) => {
    const totalMembers = team.members.length;
    const hasZeroMembers = totalMembers === 0;
    let lastValidation: CheckinValidationRecord | null = null;
    let validatedCount = 0;
    const members: CheckinMemberState[] = [];

    for (const member of team.members) {
      const memberId = toSafeInt(member.id);
      const teamNum = toSafeInt(team.number);
      const active = activeByMemberKey.get(`${teamNum}:${memberId}`);
      if (!active) {
        members.push({
          id: memberId,
          name: member.name,
          validated: false,
          validationId: null,
          validatedAt: null,
          validatedBy: null,
        });
        continue;
      }

      validatedCount += 1;
      if (
        lastValidation === null ||
        compareValidationOrder(
          active.validated_at,
          active.id,
          lastValidation.validated_at,
          lastValidation.id,
        ) > 0
      ) {
        lastValidation = active;
      }

      members.push({
        id: memberId,
        name: member.name,
        validated: true,
        validationId: toSafeInt(active.id),
        validatedAt: active.validated_at,
        validatedBy: active.validated_by,
      });
    }

    let status: CheckinTeamStatus = "not_arrived";
    if (!hasZeroMembers && validatedCount === totalMembers) {
      status = "complete";
    } else if (validatedCount > 0) {
      status = "incomplete";
    }

    return {
      teamNumber: team.number,
      teamName: team.name,
      totalMembers,
      hasZeroMembers,
      validatedCount,
      status,
      completionTime:
        status === "complete" && lastValidation
          ? lastValidation.validated_at
          : null,
      completionValidationId:
        status === "complete" && lastValidation ? lastValidation.id : null,
      members,
    };
  });

  const completeTeams = provisional
    .filter(
      (
        t,
      ): t is ProvisionalTeam & {
        completionTime: string;
        completionValidationId: number;
      } =>
        t.status === "complete" &&
        t.completionTime !== null &&
        t.completionValidationId !== null,
    )
    .sort((a, b) => {
      const cmp = compareValidationOrder(
        a.completionTime,
        a.completionValidationId,
        b.completionTime,
        b.completionValidationId,
      );
      return cmp !== 0 ? cmp : a.teamNumber - b.teamNumber;
    });

  const rankByTeam = new Map<number, number>();
  completeTeams.forEach((team, idx) => {
    const rank = idx + 1;
    if (rank <= params.completion_bonus.top_n) {
      rankByTeam.set(team.teamNumber, rank);
    }
  });

  return provisional.map((team) => {
    const bonusRank = rankByTeam.get(team.teamNumber) ?? null;

    if (team.hasZeroMembers) {
      return {
        teamNumber: team.teamNumber,
        teamName: team.teamName,
        validatedCount: 0,
        totalMembers: 0,
        hasZeroMembers: true,
        status: "not_arrived",
        completionTime: null,
        completionValidationId: null,
        bonusRank: null,
        participationPoints: 0,
        bonusPoints: 0,
        points: params.absence_points,
        members: [],
      };
    }

    const computed = computeMemberValidation(params, {
      validatedCount: team.validatedCount,
      totalMembers: team.totalMembers,
      completionRank: bonusRank,
    });

    return {
      teamNumber: team.teamNumber,
      teamName: team.teamName,
      validatedCount: team.validatedCount,
      totalMembers: team.totalMembers,
      hasZeroMembers: false,
      status: team.status,
      completionTime: team.completionTime,
      completionValidationId: team.completionValidationId,
      bonusRank,
      participationPoints: computed.detail.participationPoints as number,
      bonusPoints: computed.detail.bonusPoints as number,
      points: computed.value,
      members: team.members,
    };
  });
}
