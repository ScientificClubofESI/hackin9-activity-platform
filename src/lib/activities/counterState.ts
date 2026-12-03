import { cappedCounterParamsSchema } from "@/lib/config/schema";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import {
  computeCappedCounter,
  type CappedCounterParams,
  type RuleType,
} from "@/lib/rules";

export interface CounterTeamRow {
  teamNumber: number;
  teamName: string;
  count: number;
  points: number;
  rawPoints: number;
  capped: boolean;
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

function readDraftCount(data: unknown, maxUnits: number): number {
  if (!data || typeof data !== "object") return 0;
  const raw = (data as { count?: unknown }).count;
  if (typeof raw !== "number" || !Number.isInteger(raw)) return 0;
  return Math.max(0, Math.min(maxUnits, raw));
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
  const statesRes = await tx.query<{
    team_number: number;
    status: string | null;
    data: unknown;
  }>(
    `SELECT team_number, status, data
     FROM activity_team_state
     WHERE activity_id = $1`,
    [activityId],
  );

  const stateByTeam = new Map(statesRes.rows.map((s) => [s.team_number, s]));

  const movementPointsByTeam = new Map<number, number>();
  if (activity.status === "finished") {
    const movRes = await tx.query<{ team_number: number; points: number }>(
      `SELECT team_number, points
       FROM point_movements
       WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'`,
      [activityId],
    );
    for (const m of movRes.rows) {
      movementPointsByTeam.set(m.team_number, m.points);
    }
  }

  const rows: CounterTeamRow[] = teamsRes.rows.map((team) => {
    const st = stateByTeam.get(team.number);
    const count = readDraftCount(st?.data, params.max_units);
    const computed = computeCappedCounter(params, count);
    const points =
      activity.status === "finished"
        ? (movementPointsByTeam.get(team.number) ?? 0)
        : computed.value;

    return {
      teamNumber: team.number,
      teamName: team.name,
      count,
      points,
      rawPoints: computed.detail.rawPoints as number,
      capped: Boolean(computed.detail.capped),
    };
  });

  return {
    activity: {
      id: activity.id,
      name: activity.name,
      rule_type: activity.rule_type,
      params,
      min_points: activity.min_points,
      max_points: activity.max_points,
      status: activity.status,
      finished_at: activity.finished_at,
    },
    rows,
  };
}

export async function setCounterDraftInTx(
  tx: TxClient,
  activityId: string,
  teamNumber: number,
  count: number,
): Promise<CounterSnapshot> {
  const actRes = await tx.query<{
    id: string;
    rule_type: string;
    params: unknown;
    status: "open" | "finished";
  }>(
    `SELECT id, rule_type, params, status
     FROM activities
     WHERE id = $1
     FOR UPDATE`,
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
      "This activity is finished and read-only. Draft changes are blocked; use Corrections to adjust scores.",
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

  if (!Number.isInteger(count) || count < 0 || count > parsedParams.data.max_units) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Count must be an integer between 0 and ${parsedParams.data.max_units}.`,
    );
  }

  const teamRes = await tx.query<{ number: number }>(
    `SELECT number FROM teams WHERE number = $1 LIMIT 1`,
    [teamNumber],
  );
  if (!teamRes.rows[0]) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }

  await tx.query(
    `INSERT INTO activity_team_state (activity_id, team_number, status, data)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (activity_id, team_number) DO UPDATE
       SET status = EXCLUDED.status,
           data = EXCLUDED.data`,
    [
      activityId,
      teamNumber,
      count > 0 ? "draft" : "none",
      JSON.stringify({ count }),
    ],
  );

  return loadCounterSnapshot(tx, activityId);
}

/**
 * Single-query CTE loader for capped_counter snapshot (1 SQL round trip).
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
    states: Array<{ team_number: number; status: string | null; data: unknown }>;
    movements: Array<{ team_number: number; points: number }>;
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
     states_agg AS (
       SELECT COALESCE(json_agg(s), '[]'::json) AS rows
       FROM (
         SELECT team_number, status, data
         FROM activity_team_state
         WHERE activity_id = $1
       ) s
     ),
     mov_agg AS (
       SELECT COALESCE(json_agg(pm), '[]'::json) AS rows
       FROM (
         SELECT team_number, points
         FROM point_movements
         WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'
       ) pm
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT rows FROM teams_agg) AS teams,
       (SELECT rows FROM states_agg) AS states,
       (SELECT rows FROM mov_agg) AS movements`,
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

  const stateByTeam = new Map(
    (raw?.states ?? []).map((s) => [Number(s.team_number), s]),
  );
  const movementPointsByTeam = new Map<number, number>();
  if (activity.status === "finished") {
    for (const m of raw?.movements ?? []) {
      movementPointsByTeam.set(Number(m.team_number), Number(m.points));
    }
  }

  const rows: CounterTeamRow[] = (raw?.teams ?? []).map((team) => {
    const teamNumber = Number(team.number);
    const st = stateByTeam.get(teamNumber);
    const count = readDraftCount(st?.data, params.max_units);
    const computed = computeCappedCounter(params, count);
    const points =
      activity.status === "finished"
        ? (movementPointsByTeam.get(teamNumber) ?? 0)
        : computed.value;

    return {
      teamNumber,
      teamName: team.name,
      count,
      points,
      rawPoints: computed.detail.rawPoints as number,
      capped: Boolean(computed.detail.capped),
    };
  });

  return {
    activity: {
      id: activity.id,
      name: activity.name,
      rule_type: activity.rule_type,
      params,
      min_points: Number(activity.min_points),
      max_points: Number(activity.max_points),
      status: activity.status,
      finished_at: activity.finished_at,
    },
    rows,
  };
}

/**
 * Single-query CTE atomic counter upsert + updated row calculation (1 SQL round trip).
 */
export async function setCounterDraftFast(
  db: TxClient,
  activityId: string,
  teamNumber: number,
  count: number,
): Promise<{ updatedRow: CounterTeamRow; count: number; teamNumber: number }> {
  const res = await db.query<{
    activity: {
      id: string;
      rule_type: RuleType;
      params: unknown;
      status: "open" | "finished";
    } | null;
    team: { number: number; name: string } | null;
    upserted: number | null;
  }>(
    `WITH act AS (
       SELECT id, rule_type, params, status
       FROM activities
       WHERE id = $1
       LIMIT 1
     ),
     tm AS (
       SELECT number, name
       FROM teams
       WHERE number = $2
       LIMIT 1
     ),
     ups AS (
       INSERT INTO activity_team_state (activity_id, team_number, status, data)
       SELECT a.id, t.number, $3, $4::jsonb
       FROM act a
       CROSS JOIN tm t
       WHERE a.rule_type = 'capped_counter'
         AND a.status = 'open'
         AND $5::integer >= 0
         AND $5::integer <= COALESCE((a.params->>'max_units')::integer, $5::integer)
       ON CONFLICT (activity_id, team_number) DO UPDATE
         SET status = EXCLUDED.status,
             data = EXCLUDED.data
       RETURNING team_number
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT row_to_json(tm) FROM tm) AS team,
       (SELECT team_number FROM ups LIMIT 1) AS upserted`,
    [
      activityId,
      teamNumber,
      count > 0 ? "draft" : "none",
      JSON.stringify({ count }),
      count,
    ],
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
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This activity is finished and read-only. Draft changes are blocked; use Corrections to adjust scores.",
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
  if (!Number.isInteger(count) || count < 0 || count > parsedParams.data.max_units) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Count must be an integer between 0 and ${parsedParams.data.max_units}.`,
    );
  }
  if (!raw?.team) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }

  const computed = computeCappedCounter(parsedParams.data, count);
  const updatedRow: CounterTeamRow = {
    teamNumber: Number(raw.team.number),
    teamName: raw.team.name,
    count,
    points: computed.value,
    rawPoints: computed.detail.rawPoints as number,
    capped: Boolean(computed.detail.capped),
  };

  return { updatedRow, count, teamNumber: updatedRow.teamNumber };
}
