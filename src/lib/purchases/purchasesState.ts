import { randomInt } from "node:crypto";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { toNullableSafeInt, toSafeInt } from "@/lib/validation/ids";
import { formatSlotStartTime } from "./formatters";

export type PurchaseStatus = "open" | "closed";

export interface PurchaseTeamSummary {
  teamNumber: number;
  teamName: string;
  balance: number;
  slotNumber: number | null;
  slotOrigin: "purchase" | "draw" | null;
  extraSeconds: number;
  extraTimePaid: number;
}

export interface SlotEntry {
  number: number;
  startTime: string;
  teamNumber: number | null;
  teamName: string | null;
  origin: "purchase" | "draw" | null;
  assignedAt: string | null;
}

export interface ExtraTimeTier {
  addedSeconds: number;
  totalCost: number;
}

export interface PurchasesSnapshot {
  slotPrice: number;
  slotPurchasesStatus: PurchaseStatus;
  timePurchasesStatus: PurchaseStatus;
  slotDrawDone: boolean;
  assignedSlotsCount: number;
  totalSlotsCount: number;
  teams: PurchaseTeamSummary[];
  slots: SlotEntry[];
  tiers: ExtraTimeTier[];
}

export interface SlotPurchaseResult {
  teamNumber: number;
  slotNumber: number;
  startTime: string;
  pricePaid: number;
  newBalance: number;
  movementId: number;
}

export interface SlotDrawAssignment {
  teamNumber: number;
  teamName: string;
  slotNumber: number;
  startTime: string;
}

export interface SlotDrawResult {
  assignments: SlotDrawAssignment[];
  unassignedTeamNumbers: number[];
  unusedSlotNumbers: number[];
}

export interface ExtraTimePurchaseResult {
  teamNumber: number;
  previousSeconds: number;
  addedSeconds: number;
  pricePaid: number;
  totalPaid: number;
  newBalance: number;
  movementId: number;
}

/**
 * Unbiased Fisher-Yates shuffle using Node's cryptographically secure randomInt.
 */
export function cryptoShuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

async function readSettingValue(
  tx: TxClient,
  key: string,
  forUpdate = false,
): Promise<unknown> {
  const res = await tx.query<{ value: unknown }>(
    `SELECT value FROM settings WHERE key = $1 ${forUpdate ? "FOR UPDATE" : ""} LIMIT 1`,
    [key],
  );
  return res.rows[0]?.value;
}

async function getTeamActiveBalanceInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<number> {
  const res = await tx.query<{ balance: number }>(
    `SELECT COALESCE(SUM(points), 0)::integer AS balance
     FROM point_movements
     WHERE team_number = $1 AND status = 'active'`,
    [teamNumber],
  );
  return res.rows[0]?.balance ?? 0;
}

export async function loadPurchasesSnapshotInTx(
  tx: TxClient,
  slotPrice: number,
): Promise<PurchasesSnapshot> {
  const [settingsRes, teamsRes, balancesRes, slotsRes, tiersRes, presRes] =
    await Promise.all([
      tx.query<{ key: string; value: unknown }>(
        `SELECT key, value FROM settings
         WHERE key IN ('slot_purchases_status', 'time_purchases_status', 'slot_draw_done')`,
      ),
      tx.query<{ number: number; name: string }>(
        `SELECT number, name FROM teams ORDER BY number ASC`,
      ),
      tx.query<{ team_number: number; balance: number }>(
        `SELECT team_number, COALESCE(SUM(points), 0)::integer AS balance
         FROM point_movements
         WHERE status = 'active'
         GROUP BY team_number`,
      ),
      tx.query<{
        number: number;
        start_time: string;
        team_number: number | null;
        origin: "purchase" | "draw" | null;
        assigned_at: string | null;
      }>(
        `SELECT number, to_char(start_time, 'HH24:MI') AS start_time, team_number, origin, assigned_at
         FROM slots
         ORDER BY number ASC`,
      ),
      tx.query<{ added_seconds: number; total_cost: number }>(
        `SELECT added_seconds, total_cost FROM extra_time_tiers ORDER BY added_seconds ASC`,
      ),
      tx.query<{
        team_number: number;
        extra_seconds: number;
        extra_time_paid: number;
      }>(
        `SELECT team_number, extra_seconds, extra_time_paid FROM presentations`,
      ),
    ]);

  const settingMap = new Map(settingsRes.rows.map((s) => [s.key, s.value]));
  const slotPurchasesStatus: PurchaseStatus =
    settingMap.get("slot_purchases_status") === "closed" ? "closed" : "open";
  const timePurchasesStatus: PurchaseStatus =
    settingMap.get("time_purchases_status") === "closed" ? "closed" : "open";
  const slotDrawDone = settingMap.get("slot_draw_done") === true;

  const teamNameByNumber = new Map(
    teamsRes.rows.map((t) => [toSafeInt(t.number), t.name]),
  );
  const balanceByTeam = new Map(
    balancesRes.rows.map((b) => [toSafeInt(b.team_number), toSafeInt(b.balance)]),
  );
  const slotByTeam = new Map<
    number,
    { number: number; origin: "purchase" | "draw" | null }
  >();
  for (const s of slotsRes.rows) {
    const tn = toNullableSafeInt(s.team_number);
    if (tn !== null) {
      slotByTeam.set(tn, { number: toSafeInt(s.number), origin: s.origin });
    }
  }
  const presByTeam = new Map(
    presRes.rows.map((p) => [
      toSafeInt(p.team_number),
      {
        extra_seconds: toSafeInt(p.extra_seconds),
        extra_time_paid: toSafeInt(p.extra_time_paid),
      },
    ]),
  );

  const teams: PurchaseTeamSummary[] = teamsRes.rows.map((t) => {
    const teamNumber = toSafeInt(t.number);
    const slot = slotByTeam.get(teamNumber);
    const pres = presByTeam.get(teamNumber);
    return {
      teamNumber,
      teamName: t.name,
      balance: balanceByTeam.get(teamNumber) ?? 0,
      slotNumber: slot?.number ?? null,
      slotOrigin: slot?.origin ?? null,
      extraSeconds: pres?.extra_seconds ?? 0,
      extraTimePaid: pres?.extra_time_paid ?? 0,
    };
  });

  const slots: SlotEntry[] = slotsRes.rows.map((s) => {
    const tn = toNullableSafeInt(s.team_number);
    return {
      number: toSafeInt(s.number),
      startTime: formatSlotStartTime(s.start_time),
      teamNumber: tn,
      teamName: tn !== null ? (teamNameByNumber.get(tn) ?? null) : null,
      origin: s.origin,
      assignedAt: s.assigned_at,
    };
  });

  const tiers: ExtraTimeTier[] = tiersRes.rows.map((t) => ({
    addedSeconds: toSafeInt(t.added_seconds),
    totalCost: toSafeInt(t.total_cost),
  }));

  return {
    slotPrice,
    slotPurchasesStatus,
    timePurchasesStatus,
    slotDrawDone,
    assignedSlotsCount: slots.filter((s) => s.teamNumber !== null).length,
    totalSlotsCount: slots.length,
    teams,
    slots,
    tiers,
  };
}

/**
 * Single-query CTE loader for /tech/purchases (1 SQL round trip vs 8).
 */
export async function loadPurchasesSnapshotFast(
  db: TxClient,
  slotPrice: number,
): Promise<PurchasesSnapshot> {
  const res = await db.query<{
    settings: Array<{ key: string; value: unknown }>;
    teams: Array<{ number: number; name: string }>;
    balances: Array<{ team_number: number; balance: number }>;
    slots: Array<{
      number: number;
      start_time: string;
      team_number: number | null;
      origin: "purchase" | "draw" | null;
      assigned_at: string | null;
    }>;
    tiers: Array<{ added_seconds: number; total_cost: number }>;
    presentations: Array<{
      team_number: number;
      extra_seconds: number;
      extra_time_paid: number;
    }>;
  }>(
    `WITH st AS (
       SELECT COALESCE(json_agg(s), '[]'::json) AS rows
       FROM (
         SELECT key, value FROM settings
         WHERE key IN ('slot_purchases_status', 'time_purchases_status', 'slot_draw_done')
       ) s
     ),
     tm AS (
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
     sl AS (
       SELECT COALESCE(json_agg(s ORDER BY s.number ASC), '[]'::json) AS rows
       FROM (
         SELECT number, to_char(start_time, 'HH24:MI') AS start_time, team_number, origin, assigned_at
         FROM slots
         ORDER BY number ASC
       ) s
     ),
     tr AS (
       SELECT COALESCE(json_agg(et ORDER BY et.added_seconds ASC), '[]'::json) AS rows
       FROM (SELECT added_seconds, total_cost FROM extra_time_tiers ORDER BY added_seconds ASC) et
     ),
     pr AS (
       SELECT COALESCE(json_agg(p), '[]'::json) AS rows
       FROM (SELECT team_number, extra_seconds, extra_time_paid FROM presentations) p
     )
     SELECT
       (SELECT rows FROM st) AS settings,
       (SELECT rows FROM tm) AS teams,
       (SELECT rows FROM bal) AS balances,
       (SELECT rows FROM sl) AS slots,
       (SELECT rows FROM tr) AS tiers,
       (SELECT rows FROM pr) AS presentations`,
  );

  const row = res.rows[0];
  const settingMap = new Map(
    (row?.settings ?? []).map((s) => [s.key, s.value]),
  );
  const slotPurchasesStatus: PurchaseStatus =
    settingMap.get("slot_purchases_status") === "closed" ? "closed" : "open";
  const timePurchasesStatus: PurchaseStatus =
    settingMap.get("time_purchases_status") === "closed" ? "closed" : "open";
  const slotDrawDone = settingMap.get("slot_draw_done") === true;

  const teamNameByNumber = new Map(
    (row?.teams ?? []).map((t) => [toSafeInt(t.number), t.name]),
  );
  const balanceByTeam = new Map(
    (row?.balances ?? []).map((b) => [
      toSafeInt(b.team_number),
      toSafeInt(b.balance),
    ]),
  );
  const slotByTeam = new Map<
    number,
    { number: number; origin: "purchase" | "draw" | null }
  >();
  for (const s of row?.slots ?? []) {
    const tn = toNullableSafeInt(s.team_number);
    if (tn !== null) {
      slotByTeam.set(tn, { number: toSafeInt(s.number), origin: s.origin });
    }
  }
  const presByTeam = new Map(
    (row?.presentations ?? []).map((p) => [
      toSafeInt(p.team_number),
      {
        extra_seconds: toSafeInt(p.extra_seconds),
        extra_time_paid: toSafeInt(p.extra_time_paid),
      },
    ]),
  );

  const teams: PurchaseTeamSummary[] = (row?.teams ?? []).map((t) => {
    const teamNumber = toSafeInt(t.number);
    const slot = slotByTeam.get(teamNumber);
    const pres = presByTeam.get(teamNumber);
    return {
      teamNumber,
      teamName: t.name,
      balance: balanceByTeam.get(teamNumber) ?? 0,
      slotNumber: slot?.number ?? null,
      slotOrigin: slot?.origin ?? null,
      extraSeconds: pres?.extra_seconds ?? 0,
      extraTimePaid: pres?.extra_time_paid ?? 0,
    };
  });

  const slots: SlotEntry[] = (row?.slots ?? []).map((s) => {
    const tn = toNullableSafeInt(s.team_number);
    return {
      number: toSafeInt(s.number),
      startTime: formatSlotStartTime(s.start_time),
      teamNumber: tn,
      teamName: tn !== null ? (teamNameByNumber.get(tn) ?? null) : null,
      origin: s.origin,
      assignedAt: s.assigned_at,
    };
  });

  const tiers: ExtraTimeTier[] = (row?.tiers ?? []).map((t) => ({
    addedSeconds: toSafeInt(t.added_seconds),
    totalCost: toSafeInt(t.total_cost),
  }));

  return {
    slotPrice,
    slotPurchasesStatus,
    timePurchasesStatus,
    slotDrawDone,
    assignedSlotsCount: slots.filter((s) => s.teamNumber !== null).length,
    totalSlotsCount: slots.length,
    teams,
    slots,
    tiers,
  };
}

export async function purchaseSlotInTx(
  tx: TxClient,
  input: {
    teamNumber: number;
    slotNumber: number;
    slotPrice: number;
    organizerName: string;
  },
): Promise<SlotPurchaseResult> {
  const statusVal = await readSettingValue(tx, "slot_purchases_status", true);
  if (statusVal === "closed") {
    throw new MovementError(
      "PURCHASES_CLOSED",
      409,
      "Slot purchases are closed.",
    );
  }

  // Lock the team row first so concurrent spend operations for this team serialize.
  const teamRes = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 FOR UPDATE`,
    [input.teamNumber],
  );
  if (!teamRes.rows[0]) {
    throw new MovementError("NOT_FOUND", 404, `Team ${input.teamNumber} not found.`);
  }

  const existingSlotRes = await tx.query<{ number: number }>(
    `SELECT number FROM slots WHERE team_number = $1 LIMIT 1`,
    [input.teamNumber],
  );
  if (existingSlotRes.rows[0]) {
    throw new MovementError(
      "ALREADY_SERVED",
      409,
      `Team ${input.teamNumber} already has slot #${existingSlotRes.rows[0].number}.`,
    );
  }

  const balance = await getTeamActiveBalanceInTx(tx, input.teamNumber);
  if (balance < input.slotPrice) {
    throw new MovementError(
      "INSUFFICIENT_BALANCE",
      409,
      `Insufficient balance (${balance} HP; ${input.slotPrice} HP required).`,
    );
  }

  // Conditional update ensures only the first concurrent buyer succeeds.
  const updatedSlot = await tx.query<{
    number: number;
    start_time: string;
  }>(
    `UPDATE slots
     SET team_number = $1,
         origin = 'purchase',
         assigned_at = now()
     WHERE number = $2 AND team_number IS NULL
     RETURNING number, to_char(start_time, 'HH24:MI') AS start_time`,
    [input.teamNumber, input.slotNumber],
  );

  const claimedSlot = updatedSlot.rows[0];
  if (!claimedSlot) {
    const slotExists = await tx.query<{ number: number }>(
      `SELECT number FROM slots WHERE number = $1 LIMIT 1`,
      [input.slotNumber],
    );
    if (!slotExists.rows[0]) {
      throw new MovementError("NOT_FOUND", 404, `Slot #${input.slotNumber} not found.`);
    }
    throw new MovementError(
      "SLOT_TAKEN",
      409,
      `Slot #${input.slotNumber} is already taken by another team.`,
    );
  }

  const startTime = formatSlotStartTime(claimedSlot.start_time);
  const movementRes = await tx.query<{ id: number }>(
    `INSERT INTO point_movements (
       team_number, kind, points, result, rule_snapshot, entered_by
     )
     VALUES ($1, 'slot_purchase', $2, $3::jsonb, $4::jsonb, $5)
     RETURNING id`,
    [
      input.teamNumber,
      -input.slotPrice,
      JSON.stringify({ slotNumber: claimedSlot.number, startTime }),
      JSON.stringify({ offer: "presentation_slot", price: input.slotPrice }),
      input.organizerName,
    ],
  );

  return {
    teamNumber: input.teamNumber,
    slotNumber: toSafeInt(claimedSlot.number),
    startTime,
    pricePaid: input.slotPrice,
    newBalance: balance - input.slotPrice,
    movementId: toSafeInt(movementRes.rows[0].id),
  };
}

export async function closeSlotPurchasesInTx(tx: TxClient): Promise<void> {
  await tx.query(
    `INSERT INTO settings (key, value)
     VALUES ('slot_purchases_status', '"closed"'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = '"closed"'::jsonb`,
  );
}

export async function drawRemainingSlotsInTx(
  tx: TxClient,
): Promise<SlotDrawResult> {
  const statusVal = await readSettingValue(tx, "slot_purchases_status", true);
  if (statusVal !== "closed") {
    throw new MovementError(
      "VALIDATION",
      409,
      "Close slot purchases before running the random draw.",
    );
  }

  const drawClaim = await tx.query<{ key: string }>(
    `UPDATE settings
     SET value = 'true'::jsonb
     WHERE key = 'slot_draw_done' AND value = 'false'::jsonb
     RETURNING key`,
  );

  if ((drawClaim.rowCount ?? drawClaim.rows.length) === 0) {
    throw new MovementError(
      "DRAW_ALREADY_DONE",
      409,
      "The random draw has already been executed and cannot be run twice.",
    );
  }

  const freeSlotsRes = await tx.query<{ number: number; start_time: string }>(
    `SELECT number, to_char(start_time, 'HH24:MI') AS start_time
     FROM slots
     WHERE team_number IS NULL
     ORDER BY number ASC
     FOR UPDATE`,
  );

  const unslottedTeamsRes = await tx.query<{ number: number; name: string }>(
    `SELECT t.number, t.name
     FROM teams t
     WHERE NOT EXISTS (
       SELECT 1 FROM slots s WHERE s.team_number = t.number
     )
     ORDER BY t.number ASC`,
  );

  const shuffledSlots = cryptoShuffle(freeSlotsRes.rows);
  const assignCount = Math.min(
    unslottedTeamsRes.rows.length,
    shuffledSlots.length,
  );

  const assignments: SlotDrawAssignment[] = [];
  for (let i = 0; i < assignCount; i++) {
    const team = unslottedTeamsRes.rows[i];
    const slot = shuffledSlots[i];
    const updated = await tx.query<{ number: number }>(
      `UPDATE slots
       SET team_number = $1,
           origin = 'draw',
           assigned_at = now()
       WHERE number = $2 AND team_number IS NULL
       RETURNING number`,
      [team.number, slot.number],
    );
    if (!updated.rows[0]) {
      throw new MovementError(
        "SLOT_TAKEN",
        409,
        `Slot #${slot.number} could not be assigned during draw.`,
      );
    }

    assignments.push({
      teamNumber: team.number,
      teamName: team.name,
      slotNumber: slot.number,
      startTime: formatSlotStartTime(slot.start_time),
    });
  }

  return {
    assignments,
    unassignedTeamNumbers: unslottedTeamsRes.rows
      .slice(assignCount)
      .map((t) => t.number),
    unusedSlotNumbers: shuffledSlots.slice(assignCount).map((s) => s.number),
  };
}

export async function purchaseExtraTimeInTx(
  tx: TxClient,
  input: {
    teamNumber: number;
    tierSeconds: number;
    organizerName: string;
  },
): Promise<ExtraTimePurchaseResult> {
  const statusVal = await readSettingValue(tx, "time_purchases_status", true);
  if (statusVal === "closed") {
    throw new MovementError(
      "PURCHASES_CLOSED",
      409,
      "Extra time purchases are closed.",
    );
  }

  const tierRes = await tx.query<{
    added_seconds: number;
    total_cost: number;
  }>(
    `SELECT added_seconds, total_cost
     FROM extra_time_tiers
     WHERE added_seconds = $1
     LIMIT 1`,
    [input.tierSeconds],
  );
  const tier = tierRes.rows[0];
  if (!tier) {
    throw new MovementError(
      "NOT_FOUND",
      404,
      `Extra time tier +${input.tierSeconds}s does not exist.`,
    );
  }

  // Lock the team row first before checking balance and presentations.
  const teamRes = await tx.query<{ number: number }>(
    `SELECT number FROM teams WHERE number = $1 FOR UPDATE`,
    [input.teamNumber],
  );
  if (!teamRes.rows[0]) {
    throw new MovementError("NOT_FOUND", 404, `Team ${input.teamNumber} not found.`);
  }

  const presRes = await tx.query<{
    extra_seconds: number;
    extra_time_paid: number;
  }>(
    `SELECT extra_seconds, extra_time_paid
     FROM presentations
     WHERE team_number = $1
     FOR UPDATE`,
    [input.teamNumber],
  );

  const currentSeconds = presRes.rows[0]?.extra_seconds ?? 0;
  const currentPaid = presRes.rows[0]?.extra_time_paid ?? 0;

  if (tier.added_seconds <= currentSeconds) {
    throw new MovementError(
      "VALIDATION",
      409,
      "Teams cannot select the same extra time tier or downgrade.",
    );
  }

  const price = tier.total_cost - currentPaid;
  if (price <= 0) {
    throw new MovementError(
      "VALIDATION",
      409,
      "Upgrade price must be greater than zero.",
    );
  }

  const balance = await getTeamActiveBalanceInTx(tx, input.teamNumber);
  if (balance < price) {
    throw new MovementError(
      "INSUFFICIENT_BALANCE",
      409,
      `Insufficient balance (${balance} HP; ${price} HP required).`,
    );
  }

  const movementRes = await tx.query<{ id: number }>(
    `INSERT INTO point_movements (
       team_number, kind, points, result, rule_snapshot, entered_by
     )
     VALUES ($1, 'time_purchase', $2, $3::jsonb, $4::jsonb, $5)
     RETURNING id`,
    [
      input.teamNumber,
      -price,
      JSON.stringify({
        previousSeconds: currentSeconds,
        addedSeconds: tier.added_seconds,
        previousPaid: currentPaid,
        totalCost: tier.total_cost,
        pricePaid: price,
      }),
      JSON.stringify({
        offer: "extra_time",
        added_seconds: tier.added_seconds,
        total_cost: tier.total_cost,
      }),
      input.organizerName,
    ],
  );

  await tx.query(
    `INSERT INTO presentations (team_number, extra_seconds, extra_time_paid)
     VALUES ($1, $2, $3)
     ON CONFLICT (team_number) DO UPDATE
       SET extra_seconds = EXCLUDED.extra_seconds,
           extra_time_paid = EXCLUDED.extra_time_paid`,
    [input.teamNumber, tier.added_seconds, tier.total_cost],
  );

  return {
    teamNumber: input.teamNumber,
    previousSeconds: currentSeconds,
    addedSeconds: tier.added_seconds,
    pricePaid: price,
    totalPaid: tier.total_cost,
    newBalance: balance - price,
    movementId: toSafeInt(movementRes.rows[0].id),
  };
}

export async function closeTimePurchasesInTx(tx: TxClient): Promise<void> {
  await tx.query(
    `INSERT INTO settings (key, value)
     VALUES ('time_purchases_status', '"closed"'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = '"closed"'::jsonb`,
  );
}
