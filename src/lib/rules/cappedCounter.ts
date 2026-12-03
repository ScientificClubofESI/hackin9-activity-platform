import type {
  CappedCounterInput,
  CappedCounterParams,
  RuleBounds,
  RuleComputationResult,
} from "./types";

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

export function boundsCappedCounter(params: CappedCounterParams): RuleBounds {
  const maxRaw = params.max_units * params.points_per_unit;
  return {
    min_points: params.floor_points,
    max_points: Math.min(params.cap_points, Math.max(params.floor_points, maxRaw)),
  };
}
