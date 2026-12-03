import { toSafeInt } from "@/lib/validation/ids";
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
  const rowId = toSafeInt(row.id);
  const rowTeamNumber = toSafeInt(row.team_number);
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
      new Set(updated.rows.map((r) => toSafeInt(r.team_number))),
    );

    return {
      cancelledIds: updated.rows.map((r) => toSafeInt(r.id)),
      affectedTeams,
      transferId: row.transfer_id,
    };
  }

  if (row.kind === "slot_purchase") {
    const statusRes = await tx.query<{ value: unknown }>(
      `SELECT value FROM settings WHERE key = 'slot_purchases_status' FOR UPDATE`,
    );
    const slotStatus =
      typeof statusRes.rows[0]?.value === "string"
        ? statusRes.rows[0].value
        : "open";
    if (slotStatus !== "open") {
      throw new MovementError(
        "PURCHASES_CLOSED",
        409,
        "Slot purchases are closed. Slot purchases can no longer be cancelled.",
      );
    }

    const updated = await tx.query<{ id: number; team_number: number }>(
      `UPDATE point_movements
       SET status = 'cancelled',
           cancelled_by = $2,
           cancelled_at = now()
       WHERE id = $1 AND status = 'active'
       RETURNING id, team_number`,
      [rowId, input.organizerName],
    );

    await tx.query(
      `UPDATE slots
       SET team_number = NULL,
           origin = NULL,
           assigned_at = NULL
       WHERE team_number = $1 AND origin = 'purchase'`,
      [rowTeamNumber],
    );

    return {
      cancelledIds: updated.rows.map((r) => toSafeInt(r.id)),
      affectedTeams: updated.rows.map((r) => toSafeInt(r.team_number)),
      transferId: null,
    };
  }

  if (row.kind === "time_purchase") {
    const statusRes = await tx.query<{ value: unknown }>(
      `SELECT value FROM settings WHERE key = 'time_purchases_status' FOR UPDATE`,
    );
    const timeStatus =
      typeof statusRes.rows[0]?.value === "string"
        ? statusRes.rows[0].value
        : "open";
    if (timeStatus !== "open") {
      throw new MovementError(
        "PURCHASES_CLOSED",
        409,
        "Extra time purchases are closed. Time purchases can no longer be cancelled.",
      );
    }

    await tx.query(`SELECT number FROM teams WHERE number = $1 FOR UPDATE`, [
      rowTeamNumber,
    ]);

    const updated = await tx.query<{ id: number; team_number: number }>(
      `UPDATE point_movements
       SET status = 'cancelled',
           cancelled_by = $2,
           cancelled_at = now()
       WHERE id = $1 AND status = 'active'
       RETURNING id, team_number`,
      [rowId, input.organizerName],
    );

    const remainingRes = await tx.query<{ total_paid: number }>(
      `SELECT COALESCE(SUM(-points), 0)::integer AS total_paid
       FROM point_movements
       WHERE team_number = $1 AND kind = 'time_purchase' AND status = 'active'`,
      [rowTeamNumber],
    );
    const totalPaid = toSafeInt(remainingRes.rows[0]?.total_paid);

    let nextExtraSeconds = 0;
    if (totalPaid > 0) {
      const tierRes = await tx.query<{ added_seconds: number }>(
        `SELECT added_seconds
         FROM extra_time_tiers
         WHERE total_cost = $1
         LIMIT 1`,
        [totalPaid],
      );
      nextExtraSeconds = toSafeInt(tierRes.rows[0]?.added_seconds);
    }

    await tx.query(
      `INSERT INTO presentations (team_number, extra_seconds, extra_time_paid)
       VALUES ($1, $2, $3)
       ON CONFLICT (team_number) DO UPDATE
         SET extra_seconds = EXCLUDED.extra_seconds,
             extra_time_paid = EXCLUDED.extra_time_paid`,
      [rowTeamNumber, nextExtraSeconds, totalPaid],
    );

    return {
      cancelledIds: updated.rows.map((r) => toSafeInt(r.id)),
      affectedTeams: updated.rows.map((r) => toSafeInt(r.team_number)),
      transferId: null,
    };
  }

  const updated = await tx.query<{ id: number; team_number: number }>(
    `UPDATE point_movements
     SET status = 'cancelled',
         cancelled_by = $2,
         cancelled_at = now()
     WHERE id = $1 AND status = 'active'
     RETURNING id, team_number`,
    [rowId, input.organizerName],
  );

  if (
    row.kind === "activity" &&
    row.activity_id &&
    row.rule_snapshot?.rule_type === "capped_counter"
  ) {
    await tx.query(
      `INSERT INTO activity_team_state (activity_id, team_number, status, data)
       VALUES ($1, $2, 'none', '{"count":0}'::jsonb)
       ON CONFLICT (activity_id, team_number) DO UPDATE
         SET status = EXCLUDED.status,
             data = EXCLUDED.data`,
      [row.activity_id, rowTeamNumber],
    );
  }

  return {
    cancelledIds: updated.rows.map((r) => toSafeInt(r.id)),
    affectedTeams: updated.rows.map((r) => toSafeInt(r.team_number)),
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
  const rowId = toSafeInt(row.id);
  const rowTeamNumber = toSafeInt(row.team_number);
  if (row.status === "cancelled") {
    throw new MovementError(
      "ALREADY_CANCELLED",
      409,
      "Cannot correct a movement that is already cancelled.",
    );
  }
  if (
    row.kind === "transfer" ||
    row.kind === "slot_purchase" ||
    row.kind === "time_purchase"
  ) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Purchases and transfers cannot be edited in place; cancel the entry instead.",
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
    [rowId, input.organizerName],
  );

  const inserted = await tx.query<{ id: number }>(
    `INSERT INTO point_movements (
       team_number, kind, points, activity_id, label, result, rule_snapshot,
       entered_by, replaces_id
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
     RETURNING id`,
    [
      rowTeamNumber,
      row.kind,
      input.newPoints,
      row.activity_id,
      nextLabel,
      JSON.stringify(nextResult),
      row.rule_snapshot ? JSON.stringify(row.rule_snapshot) : null,
      input.organizerName,
      rowId,
    ],
  );

  if (
    row.kind === "activity" &&
    row.activity_id &&
    row.rule_snapshot?.rule_type === "capped_counter" &&
    row.rule_snapshot.params &&
    typeof row.rule_snapshot.params === "object"
  ) {
    const p = row.rule_snapshot.params as {
      points_per_unit?: unknown;
      max_units?: unknown;
      cap_points?: unknown;
      floor_points?: unknown;
    };
    const ppu = typeof p.points_per_unit === "number" ? p.points_per_unit : 0;
    const maxU = typeof p.max_units === "number" ? p.max_units : 0;
    const capP = typeof p.cap_points === "number" ? p.cap_points : 0;
    const floorP = typeof p.floor_points === "number" ? p.floor_points : 0;
    if (
      ppu > 0 &&
      input.newPoints >= floorP &&
      input.newPoints <= capP &&
      input.newPoints % ppu === 0
    ) {
      const derivedCount = Math.max(0, Math.min(maxU, input.newPoints / ppu));
      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, data)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               data = EXCLUDED.data`,
        [
          row.activity_id,
          rowTeamNumber,
          derivedCount > 0 ? "scored" : "none",
          JSON.stringify({ count: derivedCount }),
        ],
      );
    }
  }

  return {
    cancelledId: rowId,
    replacementId: toSafeInt(inserted.rows[0].id),
    teamNumber: rowTeamNumber,
  };
}
