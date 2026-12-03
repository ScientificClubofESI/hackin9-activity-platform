import { cappedCounterParamsSchema } from "@/lib/config/schema";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { buildRuleSnapshot } from "@/lib/movements/snapshot";
import {
  computeCappedCounter,
  type CappedCounterParams,
  type RuleType,
} from "@/lib/rules";
import { toSafeInt } from "@/lib/validation/ids";

export interface CounterTeamRow {
  teamNumber: number;
  teamName: string;
  count: number;
  points: number;
  rawPoints: number;
  capped: boolean;
  totalHp: number;
}

export interface CounterSnapshot {
  activity: {
    id: string;
    name: string;
    rule_type: RuleType;
    params: CappedCounterParams;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
    finished_at: string | null;
  };
  rows: CounterTeamRow[];
}

export interface CounterMutationResult {
  updatedRow: CounterTeamRow;
  activityStatus: "open" | "finished";
  count: number;
  teamNumber: number;
}

interface ActiveCounterMovementRow {
  id: number | string;
  team_number: number | string;
  points: number | string;
  result: unknown;
}

export function extractCounterDigitsFromResult(
  result: unknown,
  maxUnits: number,
): number | null {
  if (!result || typeof result !== "object") return null;
  const obj = result as { digits?: unknown; count?: unknown };
  const raw =
    typeof obj.digits === "number"
      ? obj.digits
      : typeof obj.count === "number"
        ? obj.count
        : null;
  if (raw === null || !Number.isInteger(raw)) return null;
  return Math.max(0, Math.min(maxUnits, raw));
}

export function deriveCounterRowFromMovement(
  params: CappedCounterParams,
  teamNumber: number,
  teamName: string,
  activeMov: { points: number | string; result: unknown } | null | undefined,
  totalHp: number,
): CounterTeamRow {
  if (!activeMov) {
    return {
      teamNumber,
      teamName,
      count: 0,
      points: 0,
      rawPoints: 0,
      capped: false,
      totalHp,
    };
  }

  const points = toSafeInt(activeMov.points);
  const resultDigits = extractCounterDigitsFromResult(
    activeMov.result,
    params.max_units,
  );

  let count = resultDigits ?? 0;
  if (
    resultDigits === null ||
    computeCappedCounter(params, resultDigits).value !== points
  ) {
    if (
      params.points_per_unit > 0 &&
      points >= params.floor_points &&
      points <= params.cap_points &&
      points % params.points_per_unit === 0
    ) {
      count = Math.max(
        0,
        Math.min(params.max_units, points / params.points_per_unit),
      );
    }
  }

  const computed = computeCappedCounter(params, count);
  return {
    teamNumber,
    teamName,
    count,
    points,
    rawPoints: computed.detail.rawPoints as number,
    capped:
      points !== (computed.detail.rawPoints as number) ||
      Boolean(computed.detail.capped),
    totalHp,
  };
}

export async function loadCounterSnapshot(
  tx: TxClient,
  activityId: string,
): Promise<CounterSnapshot> {
  const actRes = await tx.query<{
    id: string;
    name: string;
    rule_type: RuleType;
    params: unknown;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
    finished_at: string | null;
  }>(
    `SELECT id, name, rule_type, params, min_points, max_points, status, finished_at
     FROM activities
     WHERE id = $1
     LIMIT 1`,
    [activityId],
  );

  const activity = actRes.rows[0];
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "capped_counter") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the capped_counter rule.`,
    );
  }

  const parsedParams = cappedCounterParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity capped_counter parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  const teamsRes = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams ORDER BY number ASC`,
  );

  const movRes = await tx.query<ActiveCounterMovementRow>(
    `SELECT id, team_number, points, result
     FROM point_movements
     WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'`,
    [activityId],
  );

  const totalsRes = await tx.query<{
    team_number: number | string;
    total: number | string;
  }>(`SELECT team_number, total FROM team_totals`);

  const movByTeam = new Map<number, ActiveCounterMovementRow>();
  for (const m of movRes.rows) {
    movByTeam.set(toSafeInt(m.team_number), m);
  }

  const totalByTeam = new Map<number, number>();
  for (const t of totalsRes.rows) {
    totalByTeam.set(toSafeInt(t.team_number), toSafeInt(t.total));
  }

  const rows: CounterTeamRow[] = teamsRes.rows.map((team) => {
    const teamNumber = toSafeInt(team.number);
    return deriveCounterRowFromMovement(
      params,
      teamNumber,
      team.name,
      movByTeam.get(teamNumber),
      totalByTeam.get(teamNumber) ?? 0,
    );
  });

  return {
    activity: {
      id: activity.id,
      name: activity.name,
      rule_type: activity.rule_type,
      params,
      min_points: toSafeInt(activity.min_points),
      max_points: toSafeInt(activity.max_points),
      status: activity.status,
      finished_at: activity.finished_at,
    },
    rows,
  };
}

/**
 * Atomically updates a team's Secret Card digit count AND live HP movement in ONE transaction:
 * - Locks the team row first (`FOR UPDATE`) to serialize concurrent edits per team
 * - Reads the team's active `kind='activity'` movement for this activity
 * - No-op if the count & points are unchanged
 * - Cancels the active movement (no new row) when count === 0
 * - Inserts a new movement when count > 0 and none is active
 * - Cancels old + inserts replacement (`replaces_id`) when count > 0 and one is active
 * - Keeps `activity_team_state.data.count` synchronized
 */
export async function setTeamDigitCountInTx(
  tx: TxClient,
  activityId: string,
  teamNumber: number,
  count: number,
  organizerName: string,
): Promise<CounterMutationResult> {
  if (!Number.isInteger(count) || count < 0) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Count must be a non-negative integer.",
    );
  }

  // 1. Lock the target team row first so concurrent changes for the same team serialize cleanly
  const teamRes = await tx.query<{ number: number | string; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 FOR UPDATE`,
    [teamNumber],
  );
  const team = teamRes.rows[0];
  if (!team) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }

  // 2. Read activity rules & status
  const actRes = await tx.query<{
    id: string;
    rule_type: string;
    params: unknown;
    status: "open" | "finished";
  }>(
    `SELECT id, rule_type, params, status
     FROM activities
     WHERE id = $1
     LIMIT 1`,
    [activityId],
  );
  const activity = actRes.rows[0];
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "capped_counter") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the capped_counter rule.`,
    );
  }
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This activity is closed and read-only. Use Corrections to adjust scores.",
    );
  }

  const parsedParams = cappedCounterParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity capped_counter parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  if (count > params.max_units) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Count must be an integer between 0 and ${params.max_units}.`,
    );
  }

  // 3. Read & lock current ACTIVE movement for this team & activity
  const activeRes = await tx.query<ActiveCounterMovementRow>(
    `SELECT id, team_number, points, result
     FROM point_movements
     WHERE activity_id = $1 AND team_number = $2 AND kind = 'activity' AND status = 'active'
     LIMIT 1
     FOR UPDATE`,
    [activityId, teamNumber],
  );
  const activeMov = activeRes.rows[0] ?? null;

  const computed = computeCappedCounter(params, count);
  const newPoints = count === 0 ? 0 : computed.value;

  const currentCount = activeMov
    ? deriveCounterRowFromMovement(
        params,
        teamNumber,
        team.name,
        activeMov,
        0,
      ).count
    : 0;
  const currentPoints = activeMov ? toSafeInt(activeMov.points) : 0;

  const isSameCount =
    count === 0
      ? !activeMov
      : Boolean(
          activeMov && currentCount === count && currentPoints === newPoints,
        );

  if (!isSameCount) {
    const resultPayload = {
      digits: count,
      unitLabel: params.unit_label,
      rawPoints: computed.detail.rawPoints,
      capped: computed.detail.capped,
    };
    const ruleSnapshot = buildRuleSnapshot("capped_counter", params);

    if (count === 0 || newPoints === 0) {
      if (activeMov) {
        await tx.query(
          `UPDATE point_movements
           SET status = 'cancelled',
               cancelled_by = $2,
               cancelled_at = now()
           WHERE id = $1 AND status = 'active'`,
          [toSafeInt(activeMov.id), organizerName],
        );
      }
      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, data)
         VALUES ($1, $2, 'none', '{"count":0}'::jsonb)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               data = EXCLUDED.data`,
        [activityId, teamNumber],
      );
    } else if (activeMov) {
      const oldId = toSafeInt(activeMov.id);
      await tx.query(
        `UPDATE point_movements
         SET status = 'cancelled',
             cancelled_by = $2,
             cancelled_at = now()
         WHERE id = $1 AND status = 'active'`,
        [oldId, organizerName],
      );
      await tx.query<{ id: number | string }>(
        `INSERT INTO point_movements (
           team_number, kind, points, activity_id, result, rule_snapshot,
           entered_by, replaces_id
         )
         VALUES ($1, 'activity', $2, $3, $4::jsonb, $5::jsonb, $6, $7)
         RETURNING id`,
        [
          teamNumber,
          newPoints,
          activityId,
          JSON.stringify(resultPayload),
          JSON.stringify(ruleSnapshot),
          organizerName,
          oldId,
        ],
      );
      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, data)
         VALUES ($1, $2, 'scored', $3::jsonb)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               data = EXCLUDED.data`,
        [activityId, teamNumber, JSON.stringify({ count })],
      );
    } else {
      await tx.query<{ id: number | string }>(
        `INSERT INTO point_movements (
           team_number, kind, points, activity_id, result, rule_snapshot, entered_by
         )
         VALUES ($1, 'activity', $2, $3, $4::jsonb, $5::jsonb, $6)
         RETURNING id`,
        [
          teamNumber,
          newPoints,
          activityId,
          JSON.stringify(resultPayload),
          JSON.stringify(ruleSnapshot),
          organizerName,
        ],
      );
      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, data)
         VALUES ($1, $2, 'scored', $3::jsonb)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               data = EXCLUDED.data`,
        [activityId, teamNumber, JSON.stringify({ count })],
      );
    }
  }

  // 4. Read updated live total HP for the team from team_totals
  const totalRes = await tx.query<{ total: number | string }>(
    `SELECT total FROM team_totals WHERE team_number = $1 LIMIT 1`,
    [teamNumber],
  );
  const totalHp =
    totalRes.rows[0] !== undefined ? toSafeInt(totalRes.rows[0].total) : newPoints;

  const updatedRow: CounterTeamRow = {
    teamNumber: toSafeInt(team.number),
    teamName: team.name,
    count,
    points: newPoints,
    rawPoints: computed.detail.rawPoints as number,
    capped: Boolean(computed.detail.capped),
    totalHp,
  };

  return {
    updatedRow,
    activityStatus: activity.status,
    count,
    teamNumber: updatedRow.teamNumber,
  };
}

/**
 * Single-query CTE loader for capped_counter snapshot (1 SQL round trip).
 * Active point_movements rows are the source of truth for points and digit counts,
 * paired with live `team_totals`.
 */
export async function loadCounterSnapshotFast(
  db: TxClient,
  activityId: string,
): Promise<CounterSnapshot> {
  const res = await db.query<{
    activity: {
      id: string;
      name: string;
      rule_type: RuleType;
      params: unknown;
      min_points: number;
      max_points: number;
      status: "open" | "finished";
      finished_at: string | null;
    } | null;
    teams: Array<{ number: number; name: string }>;
    movements: Array<{
      id: number | string;
      team_number: number | string;
      points: number | string;
      result: unknown;
    }>;
    totals: Array<{ team_number: number | string; total: number | string }>;
  }>(
    `WITH act AS (
       SELECT id, name, rule_type, params, min_points, max_points, status, finished_at
       FROM activities
       WHERE id = $1
       LIMIT 1
     ),
     teams_agg AS (
       SELECT COALESCE(json_agg(t ORDER BY t.number ASC), '[]'::json) AS rows
       FROM (SELECT number, name FROM teams ORDER BY number ASC) t
     ),
     mov_agg AS (
       SELECT COALESCE(json_agg(pm), '[]'::json) AS rows
       FROM (
         SELECT id, team_number, points, result
         FROM point_movements
         WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'
       ) pm
     ),
     tot_agg AS (
       SELECT COALESCE(json_agg(tt), '[]'::json) AS rows
       FROM (
         SELECT team_number, total
         FROM team_totals
       ) tt
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT rows FROM teams_agg) AS teams,
       (SELECT rows FROM mov_agg) AS movements,
       (SELECT rows FROM tot_agg) AS totals`,
    [activityId],
  );

  const raw = res.rows[0];
  const activity = raw?.activity ?? null;
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "capped_counter") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the capped_counter rule.`,
    );
  }
  const parsedParams = cappedCounterParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity capped_counter parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  const movByTeam = new Map<
    number,
    { points: number | string; result: unknown }
  >();
  for (const m of raw?.movements ?? []) {
    movByTeam.set(toSafeInt(m.team_number), m);
  }

  const totalByTeam = new Map<number, number>();
  for (const t of raw?.totals ?? []) {
    totalByTeam.set(toSafeInt(t.team_number), toSafeInt(t.total));
  }

  const rows: CounterTeamRow[] = (raw?.teams ?? []).map((team) => {
    const teamNumber = toSafeInt(team.number);
    return deriveCounterRowFromMovement(
      params,
      teamNumber,
      team.name,
      movByTeam.get(teamNumber),
      totalByTeam.get(teamNumber) ?? 0,
    );
  });

  return {
    activity: {
      id: activity.id,
      name: activity.name,
      rule_type: activity.rule_type,
      params,
      min_points: toSafeInt(activity.min_points),
      max_points: toSafeInt(activity.max_points),
      status: activity.status,
      finished_at: activity.finished_at,
    },
    rows,
  };
}
