import { toSafeInt } from "@/lib/validation/ids";
import type { TxClient } from "./cancellations";

export interface EarnedCeilingDecision {
  ceiling: number | null;
  earnedExcludingCurrent: number;
  headroom: number | null;
  computedPoints: number;
  storedPoints: number;
  ceilingCapped: boolean;
  ceilingReached: boolean;
  result: Record<string, unknown>;
}

/**
 * Single shared earned-points ceiling enforcement helper called inside every
 * activity write transaction after locking the target team row (`FOR UPDATE`).
 *
 * Counts strictly ACTIVE `kind = 'activity'` movements with positive points
 * (excluding purchases, transfers, manual adjustments, negative rows, and any
 * `excludeMovementId` being replaced in the same transaction).
 */
export async function applyEarnedCeilingInTx(
  tx: TxClient,
  params: {
    teamNumber: number;
    computedPoints: number;
    result: Record<string, unknown>;
    excludeMovementId?: number | null;
    ceilingOverride?: number | null;
  },
): Promise<EarnedCeilingDecision> {
  const ceiling = params.ceilingOverride ?? null;

  if (ceiling === null || params.computedPoints <= 0) {
    return {
      ceiling,
      earnedExcludingCurrent: 0,
      headroom: null,
      computedPoints: params.computedPoints,
      storedPoints: params.computedPoints,
      ceilingCapped: false,
      ceilingReached: false,
      result: params.result,
    };
  }

  const excludeId = params.excludeMovementId ?? null;
  const earnedRes = await tx.query<{ earned: number | string }>(
    `SELECT COALESCE(SUM(points), 0)::integer AS earned
     FROM point_movements
     WHERE team_number = $1
       AND kind = 'activity'
       AND status = 'active'
       AND points > 0
       AND ($2::bigint IS NULL OR id <> $2)`,
    [params.teamNumber, excludeId],
  );

  const earnedExcludingCurrent = earnedRes.rows[0]
    ? toSafeInt(earnedRes.rows[0].earned)
    : 0;
  const headroom = Math.max(0, ceiling - earnedExcludingCurrent);
  const storedPoints = Math.min(params.computedPoints, headroom);
  const ceilingCapped = storedPoints < params.computedPoints;
  const ceilingReached = ceilingCapped && storedPoints === 0;

  const result: Record<string, unknown> = ceilingCapped
    ? {
        ...params.result,
        capped: true,
        ceilingCapped: true,
        computedPoints: params.computedPoints,
        earnedCeiling: ceiling,
      }
    : params.result;

  return {
    ceiling,
    earnedExcludingCurrent,
    headroom,
    computedPoints: params.computedPoints,
    storedPoints,
    ceilingCapped,
    ceilingReached,
    result,
  };
}
