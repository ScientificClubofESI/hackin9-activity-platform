import type {
  CappedCounterInput,
  CappedCounterParams,
  RuleBounds,
  RuleComputationResult,
} from "./types";

export interface TargetedCounterEntry {
  targetTeam: number;
  digits: number;
  rawPoints: number;
  points: number;
  capped: boolean;
}

export interface TargetedCounterResult {
  points: number;
  totalDigits: number;
  rawPoints: number;
  capped: boolean;
  perTarget: TargetedCounterEntry[];
}

export function computeCappedCounter(
  params: CappedCounterParams,
  input: CappedCounterInput | number,
): RuleComputationResult {
  const count = typeof input === "number" ? input : input.count;

  if (!Number.isInteger(count) || count < 0) {
    throw new Error("count must be a non-negative integer.");
  }
  if (count > params.max_units) {
    throw new Error(`count cannot exceed max_units (${params.max_units}).`);
  }

  const rawPoints = count * params.points_per_unit;
  const floored = Math.max(params.floor_points, rawPoints);
  const value = Math.min(params.cap_points, floored);

  return {
    value,
    detail: {
      count,
      unitLabel: params.unit_label,
      rawPoints,
      capped: rawPoints > params.cap_points,
    },
  };
}

/**
 * Pure computation for targeted Secret Card Deduction (`capped_counter`):
 * - Ignores `ownTeam` if present in `countsByTarget`.
 * - Rejects negative, fractional, or `> max_units` counts instead of clamping.
 * - Supports both `"per_target"` (cap applied per target team, then summed) and
 *   `"per_team"` (single cap applied to the team's combined total).
 */
export function computeTargetedCounter(
  params: CappedCounterParams,
  countsByTarget:
    | Record<string | number, number>
    | Map<number, number>
    | Array<{ targetTeam: number; count: number }>,
  ownTeam?: number,
): TargetedCounterResult {
  const scope = params.cap_scope ?? "per_team";
  const entries: Array<[number, number]> = [];

  if (countsByTarget instanceof Map) {
    for (const [k, v] of countsByTarget.entries()) {
      entries.push([Number(k), v]);
    }
  } else if (Array.isArray(countsByTarget)) {
    for (const item of countsByTarget) {
      entries.push([item.targetTeam, item.count]);
    }
  } else {
    for (const [k, v] of Object.entries(countsByTarget)) {
      entries.push([Number(k), v]);
    }
  }

  entries.sort((a, b) => a[0] - b[0]);

  const perTarget: TargetedCounterEntry[] = [];
  let totalDigits = 0;
  let totalRawPoints = 0;
  let sumPerTargetPoints = 0;

  for (const [targetTeam, rawCount] of entries) {
    if (!Number.isInteger(targetTeam) || targetTeam <= 0) {
      throw new Error("targetTeam must be a positive integer.");
    }
    if (ownTeam !== undefined && targetTeam === ownTeam) {
      continue;
    }
    if (!Number.isInteger(rawCount) || rawCount < 0) {
      throw new Error("count must be a non-negative integer.");
    }
    if (rawCount > params.max_units) {
      throw new Error(
        `count for target team ${targetTeam} cannot exceed max_units (${params.max_units}).`,
      );
    }
    if (rawCount === 0) {
      continue;
    }

    const rawPoints = rawCount * params.points_per_unit;
    totalDigits += rawCount;
    totalRawPoints += rawPoints;

    if (scope === "per_target") {
      const targetPoints = Math.min(params.cap_points, rawPoints);
      const targetCapped = rawPoints > params.cap_points;
      sumPerTargetPoints += targetPoints;
      perTarget.push({
        targetTeam,
        digits: rawCount,
        rawPoints,
        points: targetPoints,
        capped: targetCapped,
      });
    } else {
      perTarget.push({
        targetTeam,
        digits: rawCount,
        rawPoints,
        points: rawPoints,
        capped: false,
      });
    }
  }

  if (scope === "per_target") {
    const points =
      totalDigits === 0
        ? params.floor_points
        : Math.max(params.floor_points, sumPerTargetPoints);
    return {
      points,
      totalDigits,
      rawPoints: totalRawPoints,
      capped: perTarget.some((e) => e.capped),
      perTarget,
    };
  }

  const floored = Math.max(params.floor_points, totalRawPoints);
  const points = Math.min(params.cap_points, floored);
  return {
    points,
    totalDigits,
    rawPoints: totalRawPoints,
    capped: totalRawPoints > params.cap_points,
    perTarget,
  };
}

export function isTargetedCappedCounter(
  params:
    | Pick<CappedCounterParams, "cap_scope" | "targeted" | "custom">
    | null
    | undefined,
): boolean {
  if (!params) return true;
  if (typeof params.targeted === "boolean") {
    return params.targeted;
  }
  if (params.custom === true) {
    return params.cap_scope === "per_target";
  }
  return true;
}

export function boundsCappedCounter(
  params: CappedCounterParams,
  options?: { teamCount?: number },
): RuleBounds {
  const scope = params.cap_scope ?? "per_team";
  if (scope === "per_target") {
    const perTargetMax = Math.min(
      params.cap_points,
      Math.max(0, params.max_units * params.points_per_unit),
    );
    const otherTeams = Math.max(0, (options?.teamCount ?? 2) - 1);
    return {
      min_points: params.floor_points,
      max_points: Math.max(params.floor_points, perTargetMax * otherTeams),
    };
  }

  const maxRaw = params.max_units * params.points_per_unit;
  return {
    min_points: params.floor_points,
    max_points: Math.min(
      params.cap_points,
      Math.max(params.floor_points, maxRaw),
    ),
  };
}
