import { randomUUID } from "node:crypto";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { toNullableSafeInt, toSafeInt } from "@/lib/validation/ids";

export interface TransfersConfigSummary {
  enabled: boolean;
  minAmount: number;
  digitPositions: number[];
  requireDigitVerified: boolean;
}

export interface TransferTeamSummary {
  teamNumber: number;
  teamName: string;
  balance: number;
}

export interface TransferHistoryItem {
  transferId: string;
  movementId: number;
  createdAt: string;
  buyerTeam: number;
  buyerName: string;
  sellerTeam: number;
  sellerName: string;
  amount: number;
  digitPosition: number;
  organizer: string;
  status: "active" | "cancelled";
  cancelledBy: string | null;
  cancelledAt: string | null;
}

export interface TransfersSnapshot {
  config: TransfersConfigSummary;
  teams: TransferTeamSummary[];
  transfers: TransferHistoryItem[];
}

export interface CreateTransferInput {
  enabled: boolean;
  minAmount: number;
  digitPositions: number[];
  requireDigitVerified: boolean;
  buyerTeam: number;
  sellerTeam: number;
  amount: number;
  digitPosition: number;
  digitVerified: boolean;
  organizerName: string;
  confirmDuplicate?: boolean;
}

export interface CreatedTransferDetail {
  transferId: string;
  buyerTeam: number;
  sellerTeam: number;
  amount: number;
  digitPosition: number;
  buyerMovementId: number;
  sellerMovementId: number;
}

export interface CreateTransferOutcome {
  created: boolean;
  duplicateWarning: boolean;
  transfer: CreatedTransferDetail | null;
}

interface RawTransferMovementRow {
  id: number;
  team_number: number;
  points: number;
  related_team: number | null;
  digit_position: number | null;
  transfer_id: string;
  entered_by: string;
  status: "active" | "cancelled";
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
}

export async function loadTransfersSnapshotInTx(
  tx: TxClient,
  config: TransfersConfigSummary,
): Promise<TransfersSnapshot> {
  const [teamsRes, balancesRes, transfersRes] = await Promise.all([
    tx.query<{ number: number; name: string }>(
      `SELECT number, name FROM teams ORDER BY number ASC`,
    ),
    tx.query<{ team_number: number; balance: number }>(
      `SELECT team_number, COALESCE(SUM(points), 0)::integer AS balance
       FROM point_movements
       WHERE status = 'active'
       GROUP BY team_number`,
    ),
    tx.query<RawTransferMovementRow>(
      `SELECT id, team_number, points, related_team, digit_position, transfer_id,
              entered_by, status, created_at, cancelled_by, cancelled_at
       FROM point_movements
       WHERE kind = 'transfer' AND transfer_id IS NOT NULL
       ORDER BY created_at DESC, id DESC`,
    ),
  ]);

  const teamNameByNumber = new Map(
    teamsRes.rows.map((t) => [toSafeInt(t.number), t.name]),
  );
  const balanceByTeam = new Map(
    balancesRes.rows.map((b) => [toSafeInt(b.team_number), toSafeInt(b.balance)]),
  );

  const teams: TransferTeamSummary[] = teamsRes.rows.map((t) => {
    const num = toSafeInt(t.number);
    return {
      teamNumber: num,
      teamName: t.name,
      balance: balanceByTeam.get(num) ?? 0,
    };
  });

  // Collapse paired debit/credit rows into one consolidated row per transfer_id.
  const grouped = new Map<string, RawTransferMovementRow[]>();
  for (const row of transfersRes.rows) {
    const normalizedRow: RawTransferMovementRow = {
      ...row,
      id: toSafeInt(row.id),
      team_number: toSafeInt(row.team_number),
      points: toSafeInt(row.points),
      related_team: toNullableSafeInt(row.related_team),
      digit_position: toNullableSafeInt(row.digit_position),
    };
    const bucket = grouped.get(normalizedRow.transfer_id) ?? [];
    bucket.push(normalizedRow);
    grouped.set(normalizedRow.transfer_id, bucket);
  }

  const transfers: TransferHistoryItem[] = [];
  for (const [transferId, pair] of grouped.entries()) {
    const buyerRow = pair.find((r) => r.points < 0) ?? pair[0];
    const sellerRow = pair.find((r) => r.points > 0) ?? pair[1] ?? buyerRow;
    const buyerTeam = buyerRow.team_number;
    const sellerTeam =
      buyerRow.points < 0 && buyerRow.related_team !== null
        ? buyerRow.related_team
        : sellerRow.team_number;
    const amount = Math.abs(buyerRow.points);
    const digitPosition =
      buyerRow.digit_position ?? sellerRow.digit_position ?? 1;

    const cancelledRow = pair.find((r) => r.status === "cancelled");
    transfers.push({
      transferId,
      movementId: buyerRow.id,
      createdAt: buyerRow.created_at,
      buyerTeam,
      buyerName: teamNameByNumber.get(buyerTeam) ?? `Team ${buyerTeam}`,
      sellerTeam,
      sellerName: teamNameByNumber.get(sellerTeam) ?? `Team ${sellerTeam}`,
      amount,
      digitPosition,
      organizer: buyerRow.entered_by,
      status: cancelledRow ? "cancelled" : "active",
      cancelledBy: cancelledRow?.cancelled_by ?? null,
      cancelledAt: cancelledRow?.cancelled_at ?? null,
    });
  }

  return { config, teams, transfers };
}

/**
 * Single-query CTE loader for /tech/transfers (1 SQL round trip vs 5).
 */
export async function loadTransfersSnapshotFast(
  db: TxClient,
  config: TransfersConfigSummary,
): Promise<TransfersSnapshot> {
  const res = await db.query<{
    teams: Array<{ number: number; name: string }>;
    balances: Array<{ team_number: number; balance: number }>;
    transfers: RawTransferMovementRow[];
  }>(
    `WITH tm AS (
       SELECT COALESCE(json_agg(t ORDER BY t.number ASC), '[]'::json) AS rows
       FROM (SELECT number, name FROM teams ORDER BY number ASC) t
     ),
     bal AS (
       SELECT COALESCE(json_agg(b), '[]'::json) AS rows
       FROM (
         SELECT team_number, COALESCE(SUM(points), 0)::integer AS balance
         FROM point_movements
         WHERE status = 'active'
         GROUP BY team_number
       ) b
     ),
     tr AS (
       SELECT COALESCE(json_agg(m ORDER BY m.created_at DESC, m.id DESC), '[]'::json) AS rows
       FROM (
         SELECT id, team_number, points, related_team, digit_position, transfer_id,
                entered_by, status, created_at, cancelled_by, cancelled_at
         FROM point_movements
         WHERE kind = 'transfer' AND transfer_id IS NOT NULL
         ORDER BY created_at DESC, id DESC
       ) m
     )
     SELECT
       (SELECT rows FROM tm) AS teams,
       (SELECT rows FROM bal) AS balances,
       (SELECT rows FROM tr) AS transfers`,
  );

  const row = res.rows[0];
  const rawTeams = row?.teams ?? [];
  const rawBalances = row?.balances ?? [];
  const rawTransfers = row?.transfers ?? [];

  const teamNameByNumber = new Map(
    rawTeams.map((t) => [toSafeInt(t.number), t.name]),
  );
  const balanceByTeam = new Map(
    rawBalances.map((b) => [toSafeInt(b.team_number), toSafeInt(b.balance)]),
  );

  const teams: TransferTeamSummary[] = rawTeams.map((t) => {
    const num = toSafeInt(t.number);
    return {
      teamNumber: num,
      teamName: t.name,
      balance: balanceByTeam.get(num) ?? 0,
    };
  });

  const grouped = new Map<string, RawTransferMovementRow[]>();
  for (const r of rawTransfers) {
    const normalizedRow: RawTransferMovementRow = {
      ...r,
      id: toSafeInt(r.id),
      team_number: toSafeInt(r.team_number),
      points: toSafeInt(r.points),
      related_team: toNullableSafeInt(r.related_team),
      digit_position: toNullableSafeInt(r.digit_position),
    };
    const bucket = grouped.get(normalizedRow.transfer_id) ?? [];
    bucket.push(normalizedRow);
    grouped.set(normalizedRow.transfer_id, bucket);
  }

  const transfers: TransferHistoryItem[] = [];
  for (const [transferId, pair] of grouped.entries()) {
    const buyerRow = pair.find((r) => r.points < 0) ?? pair[0];
    const sellerRow = pair.find((r) => r.points > 0) ?? pair[1] ?? buyerRow;
    const buyerTeam = buyerRow.team_number;
    const sellerTeam =
      buyerRow.points < 0 && buyerRow.related_team !== null
        ? buyerRow.related_team
        : sellerRow.team_number;
    const amount = Math.abs(buyerRow.points);
    const digitPosition =
      buyerRow.digit_position ?? sellerRow.digit_position ?? 1;

    const cancelledRow = pair.find((r) => r.status === "cancelled");
    transfers.push({
      transferId,
      movementId: buyerRow.id,
      createdAt: buyerRow.created_at,
      buyerTeam,
      buyerName: teamNameByNumber.get(buyerTeam) ?? `Team ${buyerTeam}`,
      sellerTeam,
      sellerName: teamNameByNumber.get(sellerTeam) ?? `Team ${sellerTeam}`,
      amount,
      digitPosition,
      organizer: buyerRow.entered_by,
      status: cancelledRow ? "cancelled" : "active",
      cancelledBy: cancelledRow?.cancelled_by ?? null,
      cancelledAt: cancelledRow?.cancelled_at ?? null,
    });
  }

  return { config, teams, transfers };
}

export async function createTransferInTx(
  tx: TxClient,
  input: CreateTransferInput,
): Promise<CreateTransferOutcome> {
  if (!input.enabled) {
    throw new MovementError(
      "TRANSFERS_DISABLED",
      409,
      "Transfers are disabled in event configuration.",
    );
  }

  if (
    !Number.isInteger(input.buyerTeam) ||
    input.buyerTeam <= 0 ||
    !Number.isInteger(input.sellerTeam) ||
    input.sellerTeam <= 0
  ) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Valid buyer and seller teams are required.",
    );
  }

  if (input.buyerTeam === input.sellerTeam) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Buyer and seller must be different teams.",
    );
  }

  if (!Number.isInteger(input.amount) || input.amount < input.minAmount) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Transfer amount must be an integer >= ${input.minAmount}.`,
    );
  }

  if (
    !Number.isInteger(input.digitPosition) ||
    !input.digitPositions.includes(input.digitPosition)
  ) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Digit position must be one of: ${input.digitPositions.join(", ")}.`,
    );
  }

  if (input.digitVerified !== true) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Digit verification is required before recording a transfer.",
    );
  }

  // Always lock teams in ascending team-number order to prevent deadlocks.
  const [firstTeam, secondTeam] =
    input.buyerTeam < input.sellerTeam
      ? [input.buyerTeam, input.sellerTeam]
      : [input.sellerTeam, input.buyerTeam];

  const firstRes = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 FOR UPDATE`,
    [firstTeam],
  );
  const secondRes = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 FOR UPDATE`,
    [secondTeam],
  );

  const lockedTeams = new Map<number, { number: number; name: string }>();
  if (firstRes.rows[0]) lockedTeams.set(firstRes.rows[0].number, firstRes.rows[0]);
  if (secondRes.rows[0]) lockedTeams.set(secondRes.rows[0].number, secondRes.rows[0]);

  const buyer = lockedTeams.get(input.buyerTeam);
  const seller = lockedTeams.get(input.sellerTeam);
  if (!buyer || !seller) {
    throw new MovementError("NOT_FOUND", 404, "Buyer or seller team not found.");
  }

  const balRes = await tx.query<{ balance: number }>(
    `SELECT COALESCE(SUM(points), 0)::integer AS balance
     FROM point_movements
     WHERE team_number = $1 AND status = 'active'`,
    [input.buyerTeam],
  );
  const buyerBalance = balRes.rows[0]?.balance ?? 0;

  if (buyerBalance < input.amount) {
    throw new MovementError(
      "INSUFFICIENT_BALANCE",
      409,
      `Insufficient buyer balance: ${buyerBalance} HP available (${input.amount} HP required).`,
    );
  }

  const dupRes = await tx.query<{ id: number }>(
    `SELECT id
     FROM point_movements
     WHERE kind = 'transfer'
       AND status = 'active'
       AND points < 0
       AND team_number = $1
       AND related_team = $2
       AND digit_position = $3
     LIMIT 1`,
    [input.buyerTeam, input.sellerTeam, input.digitPosition],
  );
  const duplicateWarning = dupRes.rows.length > 0;

  if (duplicateWarning && !input.confirmDuplicate) {
    return {
      created: false,
      duplicateWarning: true,
      transfer: null,
    };
  }

  const transferId = randomUUID();
  const ruleSnapshot = {
    offer: "transfers",
    amount: input.amount,
    digit_position: input.digitPosition,
  };

  const buyerResult = {
    role: "buyer",
    relatedTeamNumber: seller.number,
    relatedTeamName: seller.name,
    digitPosition: input.digitPosition,
    amount: input.amount,
  };
  const sellerResult = {
    role: "seller",
    relatedTeamNumber: buyer.number,
    relatedTeamName: buyer.name,
    digitPosition: input.digitPosition,
    amount: input.amount,
  };

  const buyerInsert = await tx.query<{ id: number }>(
    `INSERT INTO point_movements (
       team_number, kind, points, result, rule_snapshot, entered_by,
       transfer_id, related_team, digit_position
     )
     VALUES ($1, 'transfer', $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8)
     RETURNING id`,
    [
      buyer.number,
      -input.amount,
      JSON.stringify(buyerResult),
      JSON.stringify(ruleSnapshot),
      input.organizerName,
      transferId,
      seller.number,
      input.digitPosition,
    ],
  );

  const sellerInsert = await tx.query<{ id: number }>(
    `INSERT INTO point_movements (
       team_number, kind, points, result, rule_snapshot, entered_by,
       transfer_id, related_team, digit_position
     )
     VALUES ($1, 'transfer', $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8)
     RETURNING id`,
    [
      seller.number,
      input.amount,
      JSON.stringify(sellerResult),
      JSON.stringify(ruleSnapshot),
      input.organizerName,
      transferId,
      buyer.number,
      input.digitPosition,
    ],
  );

  return {
    created: true,
    duplicateWarning,
    transfer: {
      transferId,
      buyerTeam: buyer.number,
      sellerTeam: seller.number,
      amount: input.amount,
      digitPosition: input.digitPosition,
      buyerMovementId: toSafeInt(buyerInsert.rows[0].id),
      sellerMovementId: toSafeInt(sellerInsert.rows[0].id),
    },
  };
}
