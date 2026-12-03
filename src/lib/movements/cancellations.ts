import { MovementError } from "./errors";

export interface TxQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface TxClient {
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<TxQueryResult<T>>;
}

export interface LockedMovementRow {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  activity_id: string | null;
  label: string | null;
  result: Record<string, unknown>;
  rule_snapshot: Record<string, unknown> | null;
  entered_by: string;
  transfer_id: string | null;
  related_team: number | null;
  digit_position: number | null;
  status: "active" | "cancelled";
}

export interface CancelResult {
  cancelledIds: number[];
  affectedTeams: number[];
  transferId: string | null;
}

/**
 * Cancels a movement inside an open transaction.
 * For transfers (kind = 'transfer' with transfer_id), cancels BOTH rows sharing
 * the same transfer_id atomically. Deferred DB trigger `trg_pm_non_negative`
 * verifies every affected team total remains >= 0 on COMMIT.
 */
export async function cancelMovementInTx(
  tx: TxClient,
  input: { movementId: number; organizerName: string },
): Promise<CancelResult> {
  const found = await tx.query<LockedMovementRow>(
    `SELECT id, team_number, kind, points, activity_id, label, result, rule_snapshot,
            entered_by, transfer_id, related_team, digit_position, status
     FROM point_movements
     WHERE id = $1
     FOR UPDATE`,
    [input.movementId],
  );

  const row = found.rows[0];
  if (!row) {
    throw new MovementError("NOT_FOUND", 404, "Movement not found.");
  }
  if (row.status === "cancelled") {
    throw new MovementError(
      "ALREADY_CANCELLED",
      409,
      "This movement is already cancelled.",
    );
  }

  if (row.kind === "transfer" && row.transfer_id) {
    // Lock all rows sharing the transfer_id so both sides cancel together
    await tx.query(
      `SELECT id FROM point_movements WHERE transfer_id = $1 FOR UPDATE`,
      [row.transfer_id],
    );

    const updated = await tx.query<{ id: number; team_number: number }>(
      `UPDATE point_movements
       SET status = 'cancelled',
           cancelled_by = $2,
           cancelled_at = now()
       WHERE transfer_id = $1 AND status = 'active'
       RETURNING id, team_number`,
      [row.transfer_id, input.organizerName],
    );

    const affectedTeams = Array.from(
      new Set(updated.rows.map((r) => r.team_number)),
    );

    return {
      cancelledIds: updated.rows.map((r) => r.id),
      affectedTeams,
      transferId: row.transfer_id,
    };
  }

  const updated = await tx.query<{ id: number; team_number: number }>(
    `UPDATE point_movements
     SET status = 'cancelled',
         cancelled_by = $2,
         cancelled_at = now()
     WHERE id = $1 AND status = 'active'
     RETURNING id, team_number`,
    [row.id, input.organizerName],
  );

  return {
    cancelledIds: updated.rows.map((r) => r.id),
    affectedTeams: updated.rows.map((r) => r.team_number),
    transferId: null,
  };
}

export interface CorrectResult {
  cancelledId: number;
  replacementId: number;
  teamNumber: number;
}

/**
 * Corrects a non-transfer movement in ONE transaction: cancels the old row and inserts
 * a new row referencing `replaces_id`. Deferred DB trigger `trg_pm_non_negative` validates
 * the final total at COMMIT.
 */
export async function correctMovementInTx(
  tx: TxClient,
  input: {
    movementId: number;
    newPoints: number;
    newLabel?: string | null;
    newResult?: Record<string, unknown>;
    organizerName: string;
  },
): Promise<CorrectResult> {
  if (!Number.isInteger(input.newPoints) || input.newPoints === 0) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Replacement points must be a non-zero integer.",
    );
  }

  const found = await tx.query<LockedMovementRow>(
    `SELECT id, team_number, kind, points, activity_id, label, result, rule_snapshot,
            entered_by, transfer_id, related_team, digit_position, status
     FROM point_movements
     WHERE id = $1
     FOR UPDATE`,
    [input.movementId],
  );

  const row = found.rows[0];
  if (!row) {
    throw new MovementError("NOT_FOUND", 404, "Movement not found.");
  }
  if (row.status === "cancelled") {
    throw new MovementError(
      "ALREADY_CANCELLED",
      409,
      "Cannot correct a movement that is already cancelled.",
    );
  }
  if (row.kind === "transfer") {
    throw new MovementError(
      "VALIDATION",
      400,
      "Transfers cannot be corrected in place; cancel the transfer and create a new one.",
    );
  }

  const nextLabel =
    input.newLabel !== undefined
      ? input.newLabel?.trim() || null
      : row.label;

  if (row.kind === "manual" && !nextLabel) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Manual movements require a label.",
    );
  }

  const nextResult = input.newResult ?? row.result ?? {};

  await tx.query(
    `UPDATE point_movements
     SET status = 'cancelled',
         cancelled_by = $2,
         cancelled_at = now()
     WHERE id = $1 AND status = 'active'`,
    [row.id, input.organizerName],
  );

  const inserted = await tx.query<{ id: number }>(
    `INSERT INTO point_movements (
       team_number, kind, points, activity_id, label, result, rule_snapshot,
       entered_by, replaces_id
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
     RETURNING id`,
    [
      row.team_number,
      row.kind,
      input.newPoints,
      row.activity_id,
      nextLabel,
      JSON.stringify(nextResult),
      row.rule_snapshot ? JSON.stringify(row.rule_snapshot) : null,
      input.organizerName,
      row.id,
    ],
  );

  return {
    cancelledId: row.id,
    replacementId: inserted.rows[0].id,
    teamNumber: row.team_number,
  };
}
