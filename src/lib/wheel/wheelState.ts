import { randomInt } from "node:crypto";
import { formatGrantedTime } from "@/lib/evaluations/validation";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { formatSlotStartTime } from "@/lib/purchases/formatters";
import { readSettingValue } from "@/lib/purchases/purchasesState";
import { toSafeInt } from "@/lib/validation/ids";

export type WheelSlotOrigin = "purchase" | "draw" | "free";

export interface WheelOrderRow {
  position: number;
  slotNumber: number;
  startTime: string;
  teamNumber: number | null;
  teamName: string | null;
  origin: WheelSlotOrigin;
  extraSeconds: number;
  grantedTimeLabel: string;
  assignedAt: string | null;
}

export interface WheelTeam {
  teamNumber: number;
  teamName: string;
}

export interface WheelSpinLogEntry {
  slot: number;
  team: number;
  organizer: string;
  at: string;
  last_remaining?: boolean;
}

export interface WheelSnapshot {
  slots: WheelOrderRow[];
  remainingTeams: WheelTeam[];
  remainingSlotsCount: number;
  totalSlotsCount: number;
  slotPurchasesStatus: "open" | "closed";
  slotDrawDone: boolean;
  baseDurationMinutes: number;
}

export interface WheelSpinResult {
  team: WheelTeam;
  slot: WheelOrderRow;
  remainingTeams: WheelTeam[];
  remainingSlots: WheelOrderRow[];
  snapshot: WheelSnapshot;
  lastRemaining: boolean;
}

const WHEEL_ADVISORY_LOCK_KEY = 902026;

export async function loadWheelSnapshotInTx(
  tx: TxClient,
  baseMinutes: number,
): Promise<WheelSnapshot> {
  const [settingsRes, slotsRes, unslottedRes] = await Promise.all([
    tx.query<{ key: string; value: unknown }>(
      `SELECT key, value
       FROM settings
       WHERE key IN ('slot_purchases_status', 'slot_draw_done')`,
    ),
    tx.query<{
      number: number;
      start_time: string;
      team_number: number | null;
      origin: string | null;
      assigned_at: string | null;
      team_name: string | null;
      extra_seconds: number | null;
    }>(
      `SELECT s.number,
              to_char(s.start_time, 'HH24:MI') AS start_time,
              s.team_number,
              s.origin,
              s.assigned_at,
              t.name AS team_name,
              COALESCE(p.extra_seconds, 0) AS extra_seconds
       FROM slots s
       LEFT JOIN teams t ON t.number = s.team_number
       LEFT JOIN presentations p ON p.team_number = s.team_number
       ORDER BY s.start_time ASC, s.number ASC`,
    ),
    tx.query<{ number: number; name: string }>(
      `SELECT t.number, t.name
       FROM teams t
       WHERE NOT EXISTS (
         SELECT 1 FROM slots s WHERE s.team_number = t.number
       )
       ORDER BY t.number ASC`,
    ),
  ]);

  const settingsMap = new Map(settingsRes.rows.map((r) => [r.key, r.value]));
  const slotPurchasesStatus =
    settingsMap.get("slot_purchases_status") === "closed" ? "closed" : "open";
  const slotDrawDone = settingsMap.get("slot_draw_done") === true;

  const slots: WheelOrderRow[] = slotsRes.rows.map((row, idx) => {
    const teamNumber =
      row.team_number === null ? null : toSafeInt(row.team_number);
    const origin: WheelSlotOrigin =
      row.origin === "purchase"
        ? "purchase"
        : row.origin === "draw"
          ? "draw"
          : "free";
    const extraSeconds =
      teamNumber !== null && row.extra_seconds !== null
        ? toSafeInt(row.extra_seconds)
        : 0;

    return {
      position: idx + 1,
      slotNumber: toSafeInt(row.number),
      startTime: formatSlotStartTime(row.start_time),
      teamNumber,
      teamName: row.team_name ?? null,
      origin,
      extraSeconds,
      grantedTimeLabel: formatGrantedTime(baseMinutes, extraSeconds),
      assignedAt: row.assigned_at ?? null,
    };
  });

  const remainingTeams: WheelTeam[] = unslottedRes.rows.map((t) => ({
    teamNumber: toSafeInt(t.number),
    teamName: t.name,
  }));

  const remainingSlotsCount = slots.filter(
    (slot) => slot.teamNumber === null,
  ).length;

  return {
    slots,
    remainingTeams,
    remainingSlotsCount,
    totalSlotsCount: slots.length,
    slotPurchasesStatus,
    slotDrawDone,
    baseDurationMinutes: baseMinutes,
  };
}

export async function spinWheelInTx(
  tx: TxClient,
  input: {
    organizerName: string;
    baseMinutes: number;
    randomIntFn?: (min: number, max: number) => number;
  },
): Promise<WheelSpinResult> {
  // Serialize concurrent wheel spins in PostgreSQL so two clicks can never collide on a slot.
  await tx.query(`SELECT pg_advisory_xact_lock(${WHEEL_ADVISORY_LOCK_KEY})`);

  const purchasesStatus = await readSettingValue(
    tx,
    "slot_purchases_status",
    true,
  );
  if (purchasesStatus !== "closed") {
    throw new MovementError(
      "VALIDATION",
      409,
      "Close slot purchases before spinning the wheel.",
    );
  }

  const freeSlotsRes = await tx.query<{
    number: number;
    start_time: string;
  }>(
    `SELECT number, to_char(start_time, 'HH24:MI') AS start_time
     FROM slots
     WHERE team_number IS NULL
     ORDER BY start_time ASC, number ASC
     FOR UPDATE`,
  );

  const eligibleTeamsRes = await tx.query<{ number: number; name: string }>(
    `SELECT t.number, t.name
     FROM teams t
     WHERE NOT EXISTS (
       SELECT 1 FROM slots s WHERE s.team_number = t.number
     )
     ORDER BY t.number ASC`,
  );

  const freeSlots = freeSlotsRes.rows;
  const eligibleTeams = eligibleTeamsRes.rows;

  if (freeSlots.length === 0 || eligibleTeams.length === 0) {
    throw new MovementError(
      "DRAW_ALREADY_DONE",
      409,
      "No free slots or eligible teams remain to draw.",
    );
  }

  if (freeSlots.length !== eligibleTeams.length) {
    throw new MovementError(
      "VALIDATION",
      409,
      `Configuration mismatch: ${freeSlots.length} free slot(s) remain for ${eligibleTeams.length} eligible team(s).`,
    );
  }

  const isLastRemaining = eligibleTeams.length === 1;
  let winnerIndex = 0;

  if (!isLastRemaining) {
    const pickRandom =
      input.randomIntFn ?? ((min, max) => randomInt(min, max));
    winnerIndex = pickRandom(0, eligibleTeams.length);
    if (winnerIndex < 0 || winnerIndex >= eligibleTeams.length) {
      throw new MovementError(
        "VALIDATION",
        500,
        "Random index out of bounds during wheel spin.",
      );
    }
  }

  const winnerRow = eligibleTeams[winnerIndex];
  const winner: WheelTeam = {
    teamNumber: toSafeInt(winnerRow.number),
    teamName: winnerRow.name,
  };
  const targetSlot = freeSlots[0];
  const targetSlotNumber = toSafeInt(targetSlot.number);

  const updated = await tx.query<{
    number: number;
    assigned_at: string | null;
  }>(
    `UPDATE slots
     SET team_number = $1,
         origin = 'draw',
         assigned_at = now()
     WHERE number = $2 AND team_number IS NULL
     RETURNING number, assigned_at`,
    [winner.teamNumber, targetSlotNumber],
  );

  if ((updated.rowCount ?? updated.rows.length) !== 1 || !updated.rows[0]) {
    throw new MovementError(
      "SLOT_TAKEN",
      409,
      `Slot #${targetSlotNumber} was already assigned.`,
    );
  }

  const assignedAt = updated.rows[0].assigned_at ?? new Date().toISOString();

  // Append permanent audit trail entry to settings key 'slot_draw_log' without schema changes.
  const logRes = await tx.query<{ value: unknown }>(
    `SELECT value FROM settings WHERE key = 'slot_draw_log' FOR UPDATE`,
  );
  const existingLog = Array.isArray(logRes.rows[0]?.value)
    ? (logRes.rows[0].value as WheelSpinLogEntry[])
    : [];
  const logEntry: WheelSpinLogEntry = isLastRemaining
    ? {
        slot: targetSlotNumber,
        team: winner.teamNumber,
        organizer: input.organizerName,
        at: assignedAt,
        last_remaining: true,
      }
    : {
        slot: targetSlotNumber,
        team: winner.teamNumber,
        organizer: input.organizerName,
        at: assignedAt,
      };
  const nextLog: WheelSpinLogEntry[] = [...existingLog, logEntry];
  await tx.query(
    `INSERT INTO settings (key, value)
     VALUES ('slot_draw_log', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(nextLog)],
  );

  // Mark slot_draw_done = true only once the final free slot has been assigned.
  if (freeSlots.length === 1) {
    await tx.query(
      `INSERT INTO settings (key, value)
       VALUES ('slot_draw_done', 'true'::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb`,
    );
  }

  const snapshot = await loadWheelSnapshotInTx(tx, input.baseMinutes);
  const assignedSlot = snapshot.slots.find(
    (s) => s.slotNumber === targetSlotNumber,
  );
  if (!assignedSlot) {
    throw new MovementError(
      "NOT_FOUND",
      404,
      `Slot #${targetSlotNumber} could not be reloaded after assignment.`,
    );
  }

  return {
    team: winner,
    slot: assignedSlot,
    remainingTeams: snapshot.remainingTeams,
    remainingSlots: snapshot.slots.filter((s) => s.teamNumber === null),
    snapshot,
    lastRemaining: isLastRemaining,
  };
}
