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
