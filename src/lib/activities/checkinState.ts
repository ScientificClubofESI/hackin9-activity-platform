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
  standings: CheckinTeamStanding[];
  bonusAwardedCount: number;
  bonusLimit: number;
  zeroMemberTeamNumbers: number[];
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
 * Loads raw DB state and derives team standings, completion times, bonus ranks,
 * and points strictly on the server.
 */
export async function loadCheckinSnapshot(
  tx: TxClient,
  activityId: string,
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
