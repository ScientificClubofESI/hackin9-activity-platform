import type {
  LettersWordsCounterInput,
  LettersWordsCounterParams,
  RuleBounds,
  RuleComputationResult,
} from "./types";

function assertNonNegativeInt(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative integer.`);
  }
}

export function computeLettersWordsCounter(
  params: LettersWordsCounterParams,
  input: LettersWordsCounterInput,
): RuleComputationResult {
  assertNonNegativeInt(input.lettersCount, "lettersCount");
  assertNonNegativeInt(input.validWordsCount, "validWordsCount");

  if (!input.played) {
    return {
      value: params.absence_points,
      detail: {
        played: false,
        lettersCount: 0,
        validWordsCount: 0,
        words: [],
        rawPoints: 0,
        clampedReason: "absent",
      },
    };
  }

  const rawPoints =
    input.lettersCount * params.points_per_letter +
    input.validWordsCount * params.points_per_word;

  const floored = Math.max(params.floor_points, rawPoints);
  const value = Math.min(params.cap_points, floored);

  let clampedReason: "none" | "floor" | "cap" = "none";
  if (rawPoints < params.floor_points) {
    clampedReason = "floor";
  } else if (rawPoints > params.cap_points) {
    clampedReason = "cap";
  }

  return {
    value,
    detail: {
      played: true,
      lettersCount: input.lettersCount,
      validWordsCount: input.validWordsCount,
      words: input.words ?? [],
      rawPoints,
      clampedReason,
    },
  };
}

export function boundsLettersWordsCounter(
  params: LettersWordsCounterParams,
): RuleBounds {
  return {
    min_points: Math.min(params.absence_points, params.floor_points),
    max_points: params.cap_points,
  };
}
