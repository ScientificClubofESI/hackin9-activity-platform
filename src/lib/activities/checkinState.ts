import { memberValidationParamsSchema } from "@/lib/config/schema";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { toSafeInt } from "@/lib/validation/ids";
import {
  computeCheckinStandings,
  type CheckinMemberInput,
  type CheckinTeamStanding,
  type CheckinValidationRecord,
  type MemberValidationParams,
  type RuleType,
} from "@/lib/rules";

export interface CheckinActivityMeta {
  id: string;
  name: string;
  rule_type: RuleType;
  params: unknown;
  min_points: number;
  max_points: number;
  status: "open" | "finished";
  finished_at: string | null;
}

export interface CheckinSnapshot {
  activity: {
    id: string;
    name: string;
    rule_type: RuleType;
    params: MemberValidationParams;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
    finished_at: string | null;
  };
  earnedCeiling?: number | null;
  standings: CheckinTeamStanding[];
  bonusAwardedCount: number;
  bonusLimit: number;
  zeroMemberTeamNumbers: number[];
}

export interface CheckinMutationSnapshot extends CheckinSnapshot {
  validation: CheckinValidationRecord | null;
  updatedTeam: CheckinTeamStanding | null;
}

export function buildCheckinSnapshotFromRows(input: {
  activity: CheckinActivityMeta | null;
  teams: Array<{ number: number; name: string }>;
  members: Array<{ id: number; team_number: number; name: string }>;
  validations: CheckinValidationRecord[];
  movements?: Array<{ team_number: number; points: number }>;
  earnedCeiling?: number | null;
}): CheckinSnapshot {
  const { activity } = input;
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "member_validation") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the member validation rule.`,
    );
  }

  const parsedParams = memberValidationParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity member_validation parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  const membersByTeam = new Map<number, CheckinMemberInput[]>();
  for (const m of input.members) {
    const teamNum = toSafeInt(m.team_number);
    const list = membersByTeam.get(teamNum) ?? [];
    list.push({ id: toSafeInt(m.id), name: m.name });
    membersByTeam.set(teamNum, list);
  }

  const normalizedValidations: CheckinValidationRecord[] =
    input.validations.map((v) => ({
      ...v,
      id: toSafeInt(v.id),
      team_number: toSafeInt(v.team_number),
      member_id: toSafeInt(v.member_id),
    }));

  const teamsWithMembers = input.teams.map((t) => {
    const teamNum = toSafeInt(t.number);
    return {
      number: teamNum,
      name: t.name,
      members: membersByTeam.get(teamNum) ?? [],
    };
  });

  let standings = computeCheckinStandings(
    teamsWithMembers,
    normalizedValidations,
    params,
  );

  if (activity.status === "finished" && input.movements) {
    const movementPointsByTeam = new Map(
      input.movements.map((m) => [
        toSafeInt(m.team_number),
        toSafeInt(m.points),
      ]),
    );
    standings = standings.map((s) => ({
      ...s,
      points: movementPointsByTeam.get(s.teamNumber) ?? 0,
    }));
  }

  const bonusAwardedCount = standings.filter((s) => s.bonusRank !== null).length;
  const zeroMemberTeamNumbers = standings
    .filter((s) => s.hasZeroMembers)
    .map((s) => s.teamNumber);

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
    earnedCeiling: input.earnedCeiling ?? null,
    standings,
    bonusAwardedCount,
    bonusLimit: params.completion_bonus.top_n,
    zeroMemberTeamNumbers,
  };
}

async function assertOpenCheckinActivity(
  tx: TxClient,
  activityId: string,
): Promise<{ id: string; params: MemberValidationParams }> {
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
  if (activity.rule_type !== "member_validation") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the member validation rule.`,
    );
  }
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This check-in activity is finished and read-only. Use Corrections to adjust scores.",
    );
  }

  const parsedParams = memberValidationParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity member_validation parameters are invalid.",
    );
  }

  return { id: activity.id, params: parsedParams.data };
}

/**
 * Single-query CTE loader for check-in standings (1 round trip, no BEGIN/COMMIT).
 */
export async function loadCheckinSnapshotFast(
  db: TxClient,
  activityId: string,
  options?: { ceilingOverride?: number | null },
): Promise<CheckinSnapshot> {
  const res = await db.query<{
    activity: CheckinActivityMeta | null;
    teams: Array<{ number: number; name: string }>;
    members: Array<{ id: number; team_number: number; name: string }>;
    validations: CheckinValidationRecord[];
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
     members_agg AS (
       SELECT COALESCE(json_agg(m ORDER BY m.team_number ASC, m.id ASC), '[]'::json) AS rows
       FROM (SELECT id, team_number, name FROM members ORDER BY team_number ASC, id ASC) m
     ),
     val_agg AS (
       SELECT COALESCE(json_agg(v ORDER BY v.validated_at ASC, v.id ASC), '[]'::json) AS rows
       FROM (
         SELECT id, team_number, member_id, validated_at, validated_by, cancelled
         FROM checkin_validations
         WHERE activity_id = $1 AND NOT cancelled
       ) v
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
       (SELECT rows FROM members_agg) AS members,
       (SELECT rows FROM val_agg) AS validations,
       (SELECT rows FROM mov_agg) AS movements`,
    [activityId],
  );

  const row = res.rows[0];
  return buildCheckinSnapshotFromRows({
    activity: row?.activity ?? null,
    teams: row?.teams ?? [],
    members: row?.members ?? [],
    validations: row?.validations ?? [],
    movements: row?.movements ?? [],
    earnedCeiling: options?.ceilingOverride ?? null,
  });
}

/**
 * Single-query CTE atomic validation + snapshot rebuild (1 SQL round trip total).
 */
export async function validateCheckinMemberFast(
  db: TxClient,
  activityId: string,
  teamNumber: number,
  memberId: number,
  organizer: string,
): Promise<CheckinMutationSnapshot> {
  const res = await db.query<{
    activity: CheckinActivityMeta | null;
    member: { id: number; team_number: number } | null;
    inserted: CheckinValidationRecord | null;
    teams: Array<{ number: number; name: string }>;
    members: Array<{ id: number; team_number: number; name: string }>;
    validations: CheckinValidationRecord[];
  }>(
    `WITH act AS (
       SELECT id, name, rule_type, params, min_points, max_points, status, finished_at
       FROM activities
       WHERE id = $1
       LIMIT 1
     ),
     mem AS (
       SELECT id, team_number
       FROM members
       WHERE id = $2
       LIMIT 1
     ),
     ins AS (
       INSERT INTO checkin_validations (activity_id, team_number, member_id, validated_by)
       SELECT a.id, m.team_number, m.id, $4
       FROM act a
       JOIN mem m ON m.team_number = $3
       WHERE a.rule_type = 'member_validation'
         AND a.status = 'open'
       RETURNING id, team_number, member_id, validated_at, validated_by, cancelled
     ),
     teams_agg AS (
       SELECT COALESCE(json_agg(t ORDER BY t.number ASC), '[]'::json) AS rows
       FROM (SELECT number, name FROM teams ORDER BY number ASC) t
     ),
     members_agg AS (
       SELECT COALESCE(json_agg(m ORDER BY m.team_number ASC, m.id ASC), '[]'::json) AS rows
       FROM (SELECT id, team_number, name FROM members ORDER BY team_number ASC, id ASC) m
     ),
     val_agg AS (
       SELECT COALESCE(json_agg(v ORDER BY v.validated_at ASC, v.id ASC), '[]'::json) AS rows
       FROM (
         SELECT id, team_number, member_id, validated_at, validated_by, cancelled
         FROM checkin_validations
         WHERE activity_id = $1 AND NOT cancelled
       ) v
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT row_to_json(mem) FROM mem) AS member,
       (SELECT row_to_json(ins) FROM ins) AS inserted,
       (SELECT rows FROM teams_agg) AS teams,
       (SELECT rows FROM members_agg) AS members,
       (SELECT rows FROM val_agg) AS validations`,
    [activityId, memberId, teamNumber, organizer],
  );

  const row = res.rows[0];
  const activity = row?.activity ?? null;
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "member_validation") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the member validation rule.`,
    );
  }
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This check-in activity is finished and read-only. Use Corrections to adjust scores.",
    );
  }
  if (!row?.member) {
    throw new MovementError("NOT_FOUND", 404, "Member not found.");
  }
  if (toSafeInt(row.member.team_number) !== teamNumber) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Selected member does not belong to this team.",
    );
  }
  if (!row.inserted) {
    throw new MovementError("VALIDATION", 400, "Failed to validate member.");
  }

  const inserted: CheckinValidationRecord = {
    ...row.inserted,
    id: toSafeInt(row.inserted.id),
    team_number: toSafeInt(row.inserted.team_number),
    member_id: toSafeInt(row.inserted.member_id),
  };

  const mergedValidations = [
    ...(row.validations ?? []).filter((v) => toSafeInt(v.id) !== inserted.id),
    inserted,
  ];

  const snapshot = buildCheckinSnapshotFromRows({
    activity,
    teams: row.teams ?? [],
    members: row.members ?? [],
    validations: mergedValidations,
  });

  return {
    ...snapshot,
    validation: inserted,
    updatedTeam:
      snapshot.standings.find((s) => s.teamNumber === teamNumber) ?? null,
  };
}

/**
 * Single-query CTE atomic cancellation + snapshot rebuild (1 SQL round trip total).
 */
export async function cancelCheckinValidationFast(
  db: TxClient,
  activityId: string,
  validationId: number,
): Promise<CheckinMutationSnapshot> {
  const res = await db.query<{
    activity: CheckinActivityMeta | null;
    updated: { id: number; team_number: number; member_id: number } | null;
    existing: { id: number; cancelled: boolean } | null;
    teams: Array<{ number: number; name: string }>;
    members: Array<{ id: number; team_number: number; name: string }>;
    validations: CheckinValidationRecord[];
  }>(
    `WITH act AS (
       SELECT id, name, rule_type, params, min_points, max_points, status, finished_at
       FROM activities
       WHERE id = $1
       LIMIT 1
     ),
     upd AS (
       UPDATE checkin_validations cv
       SET cancelled = true
       FROM act a
       WHERE cv.id = $2
         AND cv.activity_id = a.id
         AND a.rule_type = 'member_validation'
         AND a.status = 'open'
         AND NOT cv.cancelled
       RETURNING cv.id, cv.team_number, cv.member_id
     ),
     existing AS (
       SELECT id, cancelled
       FROM checkin_validations
       WHERE id = $2 AND activity_id = $1
       LIMIT 1
     ),
     teams_agg AS (
       SELECT COALESCE(json_agg(t ORDER BY t.number ASC), '[]'::json) AS rows
       FROM (SELECT number, name FROM teams ORDER BY number ASC) t
     ),
     members_agg AS (
       SELECT COALESCE(json_agg(m ORDER BY m.team_number ASC, m.id ASC), '[]'::json) AS rows
       FROM (SELECT id, team_number, name FROM members ORDER BY team_number ASC, id ASC) m
     ),
     val_agg AS (
       SELECT COALESCE(json_agg(v ORDER BY v.validated_at ASC, v.id ASC), '[]'::json) AS rows
       FROM (
         SELECT id, team_number, member_id, validated_at, validated_by, cancelled
         FROM checkin_validations
         WHERE activity_id = $1 AND NOT cancelled AND id <> $2
       ) v
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT row_to_json(upd) FROM upd) AS updated,
       (SELECT row_to_json(existing) FROM existing) AS existing,
       (SELECT rows FROM teams_agg) AS teams,
       (SELECT rows FROM members_agg) AS members,
       (SELECT rows FROM val_agg) AS validations`,
    [activityId, validationId],
  );

  const row = res.rows[0];
  const activity = row?.activity ?? null;
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "member_validation") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the member validation rule.`,
    );
  }
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This check-in activity is finished and read-only. Use Corrections to adjust scores.",
    );
  }
  if (!row?.updated) {
    if (row?.existing?.cancelled) {
      throw new MovementError(
        "ALREADY_CANCELLED",
        409,
        "This validation has already been cancelled.",
      );
    }
    throw new MovementError("NOT_FOUND", 404, "Validation record not found.");
  }

  const teamNumber = toSafeInt(row.updated.team_number);
  const snapshot = buildCheckinSnapshotFromRows({
    activity,
    teams: row.teams ?? [],
    members: row.members ?? [],
    validations: (row.validations ?? []).filter(
      (v) => toSafeInt(v.id) !== validationId,
    ),
  });

  return {
    ...snapshot,
    validation: null,
    updatedTeam:
      snapshot.standings.find((s) => s.teamNumber === teamNumber) ?? null,
  };
}

/**
 * Loads raw DB state and derives team standings, completion times, bonus ranks,
 * and points strictly on the server.
 */
export async function loadCheckinSnapshot(
  tx: TxClient,
  activityId: string,
  options?: { ceilingOverride?: number | null },
): Promise<CheckinSnapshot> {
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
  if (activity.rule_type !== "member_validation") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the member validation rule.`,
    );
  }

  const parsedParams = memberValidationParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity member_validation parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  const teamsRes = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams ORDER BY number ASC`,
  );
  const membersRes = await tx.query<{
    id: number;
    team_number: number;
    name: string;
  }>(
    `SELECT id, team_number, name FROM members ORDER BY team_number ASC, id ASC`,
  );
  const validationsRes = await tx.query<CheckinValidationRecord>(
    `SELECT id, team_number, member_id, validated_at, validated_by, cancelled
     FROM checkin_validations
     WHERE activity_id = $1 AND NOT cancelled
     ORDER BY validated_at ASC, id ASC`,
    [activityId],
  );

  const membersByTeam = new Map<number, CheckinMemberInput[]>();
  for (const m of membersRes.rows) {
    const teamNum = toSafeInt(m.team_number);
    const list = membersByTeam.get(teamNum) ?? [];
    list.push({ id: toSafeInt(m.id), name: m.name });
    membersByTeam.set(teamNum, list);
  }

  const normalizedValidations: CheckinValidationRecord[] =
    validationsRes.rows.map((v) => ({
      ...v,
      id: toSafeInt(v.id),
      team_number: toSafeInt(v.team_number),
      member_id: toSafeInt(v.member_id),
    }));

  const teamsWithMembers = teamsRes.rows.map((t) => {
    const teamNum = toSafeInt(t.number);
    return {
      number: teamNum,
      name: t.name,
      members: membersByTeam.get(teamNum) ?? [],
    };
  });

  let standings = computeCheckinStandings(
    teamsWithMembers,
    normalizedValidations,
    params,
  );

  if (activity.status === "finished") {
    const movementsRes = await tx.query<{
      team_number: number;
      points: number;
    }>(
      `SELECT team_number, points
       FROM point_movements
       WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'`,
      [activityId],
    );
    const movementPointsByTeam = new Map(
      movementsRes.rows.map((m) => [
        toSafeInt(m.team_number),
        toSafeInt(m.points),
      ]),
    );
    standings = standings.map((s) => ({
      ...s,
      points: movementPointsByTeam.get(s.teamNumber) ?? 0,
    }));
  }

  const bonusAwardedCount = standings.filter((s) => s.bonusRank !== null).length;
  const zeroMemberTeamNumbers = standings
    .filter((s) => s.hasZeroMembers)
    .map((s) => s.teamNumber);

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
    earnedCeiling: options?.ceilingOverride ?? null,
    standings,
    bonusAwardedCount,
    bonusLimit: params.completion_bonus.top_n,
    zeroMemberTeamNumbers,
  };
}

export async function validateCheckinMemberInTx(
  tx: TxClient,
  activityId: string,
  teamNumber: number,
  memberId: number,
  organizer: string,
): Promise<CheckinValidationRecord> {
  await assertOpenCheckinActivity(tx, activityId);

  const memberRes = await tx.query<{ id: number; team_number: number }>(
    `SELECT id, team_number FROM members WHERE id = $1 LIMIT 1`,
    [memberId],
  );
  const member = memberRes.rows[0];
  if (!member) {
    throw new MovementError("NOT_FOUND", 404, "Member not found.");
  }
  if (toSafeInt(member.team_number) !== teamNumber) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Selected member does not belong to this team.",
    );
  }

  const inserted = await tx.query<CheckinValidationRecord>(
    `INSERT INTO checkin_validations (activity_id, team_number, member_id, validated_by)
     VALUES ($1, $2, $3, $4)
     RETURNING id, team_number, member_id, validated_at, validated_by, cancelled`,
    [activityId, teamNumber, memberId, organizer],
  );

  const row = inserted.rows[0];
  return {
    ...row,
    id: toSafeInt(row.id),
    team_number: toSafeInt(row.team_number),
    member_id: toSafeInt(row.member_id),
  };
}

export async function cancelCheckinValidationInTx(
  tx: TxClient,
  activityId: string,
  validationId: number,
): Promise<{ id: number }> {
  await assertOpenCheckinActivity(tx, activityId);

  const updated = await tx.query<{ id: number }>(
    `UPDATE checkin_validations
     SET cancelled = true
     WHERE id = $1 AND activity_id = $2 AND NOT cancelled
     RETURNING id`,
    [validationId, activityId],
  );

  if (updated.rows[0]) {
    return { id: toSafeInt(updated.rows[0].id) };
  }

  const existing = await tx.query<{ id: number; cancelled: boolean }>(
    `SELECT id, cancelled
     FROM checkin_validations
     WHERE id = $1 AND activity_id = $2
     LIMIT 1`,
    [validationId, activityId],
  );

  if (existing.rows[0]?.cancelled) {
    throw new MovementError(
      "ALREADY_CANCELLED",
      409,
      "This validation has already been cancelled.",
    );
  }

  throw new MovementError("NOT_FOUND", 404, "Validation record not found.");
}
