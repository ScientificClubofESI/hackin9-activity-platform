import { toSafeInt } from "@/lib/validation/ids";
import type { TxClient } from "./cancellations";
import { applyEarnedCeilingInTx, type EarnedCeilingDecision } from "./ceiling";
import type { RuleSnapshot } from "./snapshot";

export interface ActiveTeamActivityMovement {
  id: number | string;
  points: number | string;
  result?: unknown;
}

export interface SyncTeamActivityMovementInput {
  activityId: string;
  teamNumber: number;
  computedPoints: number;
  result: Record<string, unknown>;
  ruleSnapshot: RuleSnapshot | Record<string, unknown>;
  organizerName: string;
  ceilingOverride?: number | null;
  /**
   * Optional already-locked active movement (`null` = verified none exists).
   * When omitted (`undefined`), the helper queries and locks it via `FOR UPDATE`.
   */
  activeMovement?: ActiveTeamActivityMovement | null;
  /**
   * Optional comparator invoked only when an active movement already exists and
   * `storedPoints === currentStoredPoints (> 0)`. Return `true` to replace via
   * `replaces_id` anyway (e.g. podium place or check-in completion changed).
   */
  replaceIfResultDiffers?: (
    existingResult: Record<string, unknown>,
    nextResult: Record<string, unknown>,
  ) => boolean;
}

export interface SyncTeamActivityMovementResult {
  decision: EarnedCeilingDecision;
  storedPoints: number;
  movementId: number | null;
  changed: boolean;
}

/**
 * Shared transactional live-scoring synchronizer for ALL activities.
 *
 * Caller MUST hold a row lock on `teams` (`WHERE number = $1 FOR UPDATE`) in
 * deterministic ascending team order when syncing multiple teams.
 *
 * - Enforces the global earned-points ceiling via `applyEarnedCeilingInTx`.
 * - Ensures at most one active `kind = 'activity'` movement per `(activity_id, team_number)`.
 * - Uses `status = 'cancelled'` + `replaces_id` chaining when points or tracked
 *   results change, cancels without inserting a 0-point row when stored points
 *   reach `0`, and skips writes completely on identical repeat saves.
 */
export async function syncTeamActivityMovementInTx(
  tx: TxClient,
  input: SyncTeamActivityMovementInput,
): Promise<SyncTeamActivityMovementResult> {
  let activeMov: ActiveTeamActivityMovement | null;
  if (input.activeMovement !== undefined) {
    activeMov = input.activeMovement;
  } else {
    const activeRes = await tx.query<{
      id: number | string;
      team_number: number | string;
      points: number | string;
      result: unknown;
    }>(
      `SELECT id, team_number, points, result
       FROM point_movements
       WHERE activity_id = $1 AND team_number = $2 AND kind = 'activity' AND status = 'active'
       LIMIT 1
       FOR UPDATE`,
      [input.activityId, input.teamNumber],
    );
    activeMov = activeRes.rows[0] ?? null;
  }

  const activeId = activeMov ? toSafeInt(activeMov.id) : null;
  const decision = await applyEarnedCeilingInTx(tx, {
    teamNumber: input.teamNumber,
    computedPoints: input.computedPoints,
    result: input.result,
    excludeMovementId: activeId,
    ceilingOverride: input.ceilingOverride,
  });

  const storedPoints = decision.storedPoints;
  const currentStoredPoints = activeMov ? toSafeInt(activeMov.points) : 0;

  if (storedPoints === 0) {
    if (activeMov && activeId !== null) {
      await tx.query(
        `UPDATE point_movements
         SET status = 'cancelled',
             cancelled_by = $2,
             cancelled_at = now()
         WHERE id = $1 AND status = 'active'`,
        [activeId, input.organizerName],
      );
      return {
        decision,
        storedPoints: 0,
        movementId: null,
        changed: true,
      };
    }
    return {
      decision,
      storedPoints: 0,
      movementId: null,
      changed: false,
    };
  }

  if (!activeMov || activeId === null) {
    const inserted = await tx.query<{ id: number | string }>(
      `INSERT INTO point_movements (
         team_number, kind, points, activity_id, result, rule_snapshot, entered_by
       )
       VALUES ($1, 'activity', $2, $3, $4::jsonb, $5::jsonb, $6)
       RETURNING id`,
      [
        input.teamNumber,
        storedPoints,
        input.activityId,
        JSON.stringify(decision.result),
        JSON.stringify(input.ruleSnapshot),
        input.organizerName,
      ],
    );
    return {
      decision,
      storedPoints,
      movementId: inserted.rows[0] ? toSafeInt(inserted.rows[0].id) : null,
      changed: true,
    };
  }

  const existingResult =
    activeMov.result &&
    typeof activeMov.result === "object" &&
    !Array.isArray(activeMov.result)
      ? (activeMov.result as Record<string, unknown>)
      : {};
  const resultChanged =
    storedPoints !== currentStoredPoints ||
    Boolean(input.replaceIfResultDiffers?.(existingResult, decision.result));

  if (!resultChanged) {
    return {
      decision,
      storedPoints,
      movementId: activeId,
      changed: false,
    };
  }

  await tx.query(
    `UPDATE point_movements
     SET status = 'cancelled',
         cancelled_by = $2,
         cancelled_at = now()
     WHERE id = $1 AND status = 'active'`,
    [activeId, input.organizerName],
  );
  const replaced = await tx.query<{ id: number | string }>(
    `INSERT INTO point_movements (
       team_number, kind, points, activity_id, result, rule_snapshot,
       entered_by, replaces_id
     )
     VALUES ($1, 'activity', $2, $3, $4::jsonb, $5::jsonb, $6, $7)
     RETURNING id`,
    [
      input.teamNumber,
      storedPoints,
      input.activityId,
      JSON.stringify(decision.result),
      JSON.stringify(input.ruleSnapshot),
      input.organizerName,
      activeId,
    ],
  );

  return {
    decision,
    storedPoints,
    movementId: replaced.rows[0] ? toSafeInt(replaced.rows[0].id) : null,
    changed: true,
  };
}
