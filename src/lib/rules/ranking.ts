import type {
  RankingInput,
  RankingParams,
  RuleBounds,
  RuleComputationResult,
} from "./types";

export function computeRanking(
  params: RankingParams,
  input: RankingInput,
): RuleComputationResult {
  if (
    input.place !== undefined &&
    input.place !== null &&
    (!Number.isInteger(input.place) || input.place < 1)
  ) {
    throw new Error("place must be a positive integer or null.");
  }

  if (input.participated === false && input.place != null) {
    throw new Error("An absent team cannot hold a ranking place.");
  }

  const participated =
    input.participated ?? params.participation_default === "present";

  if (!participated) {
    return {
      value: params.absence_points,
      detail: {
        participated: false,
        place: null,
        tier: "absent",
      },
    };
  }

  if (
    input.place != null &&
    input.place >= 1 &&
    input.place <= params.podium_points.length
  ) {
    const value = params.podium_points[input.place - 1];
    return {
      value,
      detail: {
        participated: true,
        place: input.place,
        tier: "podium",
      },
    };
  }

  return {
    value: params.participation_points,
    detail: {
      participated: true,
      place: input.place ?? null,
      tier: "participation",
    },
  };
}

export function boundsRanking(params: RankingParams): RuleBounds {
  const allValues = [
    params.absence_points,
    params.participation_points,
    ...params.podium_points,
  ];
  return {
    min_points: Math.min(...allValues),
    max_points: Math.max(...allValues),
  };
}
