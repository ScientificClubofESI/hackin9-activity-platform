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

export interface RankingTeamInput {
  teamNumber: number;
  participating: boolean;
  place?: number | null;
}

export interface RankingBatchEntry {
  teamNumber: number;
  participating: boolean;
  place: number | null;
  points: number;
  tier: "podium" | "participation" | "absent";
  detail: Record<string, unknown>;
}

/**
 * Returns the number of podium places that must be filled given the number
 * of participating teams (if fewer than podium_points.length teams participate,
 * only places 1..participatingCount exist).
 */
export function getRequiredPodiumPlaces(
  participatingCount: number,
  podiumSize: number,
): number {
  if (participatingCount <= 0 || podiumSize <= 0) return 0;
  return Math.min(participatingCount, podiumSize);
}

/**
 * Pure batch computation for ranking activities.
 * Validates unique team numbers, unique places, place range, and that only
 * participating teams hold a place.
 */
export function computeRankingBatch(
  params: RankingParams,
  teams: RankingTeamInput[],
): RankingBatchEntry[] {
  const seenTeams = new Set<number>();
  const usedPlaces = new Map<number, number>();
  const maxPodiumPlace = params.podium_points.length;

  const entries: RankingBatchEntry[] = [];

  for (const team of teams) {
    if (!Number.isInteger(team.teamNumber) || team.teamNumber <= 0) {
      throw new Error("teamNumber must be a positive integer.");
    }
    if (seenTeams.has(team.teamNumber)) {
      throw new Error(`Duplicate team ${team.teamNumber} in ranking input.`);
    }
    seenTeams.add(team.teamNumber);

    const place = team.place ?? null;
    if (place !== null) {
      if (!Number.isInteger(place) || place < 1 || place > maxPodiumPlace) {
        throw new Error(
          `Place ${place} is out of range (1..${maxPodiumPlace}).`,
        );
      }
      if (!team.participating) {
        throw new Error(
          `Non-participating team ${team.teamNumber} cannot hold place #${place}.`,
        );
      }
      const existingHolder = usedPlaces.get(place);
      if (existingHolder !== undefined) {
        throw new Error(
          `Place #${place} cannot be assigned to both team ${existingHolder} and team ${team.teamNumber}.`,
        );
      }
      usedPlaces.set(place, team.teamNumber);
    }

    const computed = computeRanking(params, {
      participated: team.participating,
      place,
    });

    entries.push({
      teamNumber: team.teamNumber,
      participating: team.participating,
      place,
      points: computed.value,
      tier: computed.detail.tier as "podium" | "participation" | "absent",
      detail: computed.detail,
    });
  }

  return entries;
}

/**
 * Verifies that all available podium places (1..min(participatingCount, podiumSize))
 * are assigned before finishing the activity.
 */
export function validateRankingCompletion(
  params: RankingParams,
  teams: RankingTeamInput[],
): { ready: boolean; requiredPlaces: number; missingPlaces: number[] } {
  const entries = computeRankingBatch(params, teams);
  const participatingCount = entries.filter((e) => e.participating).length;
  const requiredPlaces = getRequiredPodiumPlaces(
    participatingCount,
    params.podium_points.length,
  );

  const filled = new Set(
    entries.map((e) => e.place).filter((p): p is number => p !== null),
  );

  const missingPlaces: number[] = [];
  for (let p = 1; p <= requiredPlaces; p++) {
    if (!filled.has(p)) {
      missingPlaces.push(p);
    }
  }

  return {
    ready: missingPlaces.length === 0,
    requiredPlaces,
    missingPlaces,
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
