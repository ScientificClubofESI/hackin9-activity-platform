import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { rankingParamsSchema } from "@/lib/config/schema";
import type { RankingParams } from "@/lib/rules/types";

export type ParticipationDefault = RankingParams["participation_default"];
export type EffectiveTeamStatus = "upcoming" | "pitched" | "present" | "absent";

export type RankingDraftAction =
  | {
      type: "set_status";
      teamNumber: number;
      status: EffectiveTeamStatus;
    }
  | {
      type: "set_team_place";
      teamNumber: number;
      place: number | null;
    }
  | {
      type: "set_podium_slot";
      place: number;
      teamNumber: number | null;
    };

export interface ActivityTeamStateRecord {
  team_number: number;
  status: string | null;
  place: number | null;
  data: Record<string, unknown>;
}

/**
 * Formats a positive 1-based rank as an English ordinal (e.g. 1st, 2nd, 3rd, 4th).
 */
export function formatOrdinalPlace(place: number): string {
  const mod100 = place % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return `${place}th`;
  }
  switch (place % 10) {
    case 1:
      return `${place}st`;
    case 2:
      return `${place}nd`;
    case 3:
      return `${place}rd`;
    default:
      return `${place}th`;
  }
}

export function formatPlaceLabel(
  place: number | null | undefined,
  emptyLabel = "—",
): string {
  if (place === null || place === undefined || !Number.isInteger(place) || place < 1) {
    return emptyLabel;
  }
  return formatOrdinalPlace(place);
}

export function getDefaultTeamStatus(
  participationDefault: ParticipationDefault,
): "upcoming" | "present" {
  return participationDefault === "present" ? "present" : "upcoming";
}

export function getEffectiveTeamStatus(
  rawStatus: string | null | undefined,
  participationDefault: ParticipationDefault,
): EffectiveTeamStatus {
  if (!rawStatus) {
    return getDefaultTeamStatus(participationDefault);
  }
  if (rawStatus === "scored") {
    return participationDefault === "present" ? "present" : "pitched";
  }
  if (
    rawStatus === "upcoming" ||
    rawStatus === "pitched" ||
    rawStatus === "present" ||
    rawStatus === "absent"
  ) {
    return rawStatus;
  }
  return getDefaultTeamStatus(participationDefault);
}

export function isTeamParticipating(
  rawStatus: string | null | undefined,
  participationDefault: ParticipationDefault,
): boolean {
  const effective = getEffectiveTeamStatus(rawStatus, participationDefault);
  return participationDefault === "absent"
    ? effective === "pitched"
    : effective === "present";
}

export function formatRankingStatusLabel(
  rawStatus: string | null | undefined,
  participationDefault: ParticipationDefault,
): string {
  const effective = getEffectiveTeamStatus(rawStatus, participationDefault);
  switch (effective) {
    case "pitched":
      return "Pitched";
    case "present":
      return "Present";
    case "absent":
      return "Absent";
    case "upcoming":
    default:
      return "Upcoming";
  }
}

function isAllowedStatusForMode(
  status: EffectiveTeamStatus,
  participationDefault: ParticipationDefault,
): boolean {
  if (participationDefault === "absent") {
    return status === "upcoming" || status === "pitched" || status === "absent";
  }
  return status === "present" || status === "absent";
}

async function assertTeamExists(tx: TxClient, teamNumber: number): Promise<void> {
  const res = await tx.query<{ number: number }>(
    `SELECT number FROM teams WHERE number = $1 LIMIT 1`,
    [teamNumber],
  );
  if (!res.rows[0]) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }
}

async function fetchActivityTeamStates(
  tx: TxClient,
  activityId: string,
): Promise<ActivityTeamStateRecord[]> {
  const res = await tx.query<ActivityTeamStateRecord>(
    `SELECT team_number, status, place, data
     FROM activity_team_state
     WHERE activity_id = $1
     ORDER BY team_number ASC`,
    [activityId],
  );
  return res.rows;
}

/**
 * Applies a persisted draft state update for an open ranking activity.
 * Refuses mutations on finished activities, enforces unique podium places,
 * and ensures non-participating teams never hold a place.
 */
export async function applyRankingDraftMutation(
  tx: TxClient,
  activityId: string,
  action: RankingDraftAction,
): Promise<{ params: RankingParams; states: ActivityTeamStateRecord[] }> {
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
  if (activity.rule_type !== "ranking") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the ranking rule.`,
    );
  }
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This activity is finished and read-only. Draft changes are blocked; use Corrections to adjust scores.",
    );
  }

  const parsedParams = rankingParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity ranking parameters are invalid.",
    );
  }
  const params = parsedParams.data;
  const maxPlace = params.podium_points.length;

  if (action.type === "set_status") {
    await assertTeamExists(tx, action.teamNumber);

    if (!isAllowedStatusForMode(action.status, params.participation_default)) {
      throw new MovementError(
        "VALIDATION",
        400,
        `Status "${action.status}" is not valid for this ranking activity.`,
      );
    }

    const participatingAfter = isTeamParticipating(
      action.status,
      params.participation_default,
    );

    if (participatingAfter) {
      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, place)
         VALUES ($1, $2, $3, NULL)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status`,
        [activity.id, action.teamNumber, action.status],
      );
    } else {
      // Clearing place keeps absent/upcoming teams out of the podium.
      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, place)
         VALUES ($1, $2, $3, NULL)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               place = NULL`,
        [activity.id, action.teamNumber, action.status],
      );
    }
  } else if (action.type === "set_team_place") {
    await assertTeamExists(tx, action.teamNumber);

    if (action.place !== null) {
      if (!Number.isInteger(action.place) || action.place < 1 || action.place > maxPlace) {
        throw new MovementError(
          "VALIDATION",
          400,
          `Place must be between 1 and ${maxPlace}.`,
        );
      }
    }

    const currentStateRes = await tx.query<{ status: string | null }>(
      `SELECT status FROM activity_team_state
       WHERE activity_id = $1 AND team_number = $2
       LIMIT 1`,
      [activity.id, action.teamNumber],
    );
    const effectiveStatus = getEffectiveTeamStatus(
      currentStateRes.rows[0]?.status,
      params.participation_default,
    );

    if (
      action.place !== null &&
      !isTeamParticipating(effectiveStatus, params.participation_default)
    ) {
      throw new MovementError(
        "VALIDATION",
        409,
        "Only participating teams can be assigned a podium place.",
      );
    }

    if (action.place !== null) {
      const holderRes = await tx.query<{ team_number: number }>(
        `SELECT team_number FROM activity_team_state
         WHERE activity_id = $1 AND place = $2 AND team_number <> $3
         LIMIT 1`,
        [activity.id, action.place, action.teamNumber],
      );
      if (holderRes.rows[0]) {
        throw new MovementError(
          "VALIDATION",
          409,
          `${formatOrdinalPlace(action.place)} place is already assigned to Team ${holderRes.rows[0].team_number}.`,
        );
      }
    }

    await tx.query(
      `INSERT INTO activity_team_state (activity_id, team_number, status, place)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (activity_id, team_number) DO UPDATE
         SET status = EXCLUDED.status,
             place = EXCLUDED.place`,
      [activity.id, action.teamNumber, effectiveStatus, action.place],
    );
  } else {
    if (!Number.isInteger(action.place) || action.place < 1 || action.place > maxPlace) {
      throw new MovementError(
        "VALIDATION",
        400,
        `Place must be between 1 and ${maxPlace}.`,
      );
    }

    if (action.teamNumber !== null) {
      await assertTeamExists(tx, action.teamNumber);

      const teamStateRes = await tx.query<{
        status: string | null;
        place: number | null;
      }>(
        `SELECT status, place FROM activity_team_state
         WHERE activity_id = $1 AND team_number = $2
         LIMIT 1`,
        [activity.id, action.teamNumber],
      );
      const effectiveStatus = getEffectiveTeamStatus(
        teamStateRes.rows[0]?.status,
        params.participation_default,
      );

      if (!isTeamParticipating(effectiveStatus, params.participation_default)) {
        throw new MovementError(
          "VALIDATION",
          409,
          `Team ${action.teamNumber} is not marked as participating and cannot take a podium place.`,
        );
      }

      const existingPlace = teamStateRes.rows[0]?.place ?? null;
      if (existingPlace !== null && existingPlace !== action.place) {
        throw new MovementError(
          "VALIDATION",
          409,
          `Team ${action.teamNumber} already holds ${formatOrdinalPlace(existingPlace)} place. Clear that slot first.`,
        );
      }

      // Free the target podium slot from any previous holder before assigning the new team.
      await tx.query(
        `UPDATE activity_team_state
         SET place = NULL
         WHERE activity_id = $1 AND place = $2 AND team_number <> $3`,
        [activity.id, action.place, action.teamNumber],
      );

      await tx.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, place)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               place = EXCLUDED.place`,
        [activity.id, action.teamNumber, effectiveStatus, action.place],
      );
    } else {
      await tx.query(
        `UPDATE activity_team_state
         SET place = NULL
         WHERE activity_id = $1 AND place = $2`,
        [activity.id, action.place],
      );
    }
  }

  const states = await fetchActivityTeamStates(tx, activity.id);
  return { params, states };
}

/**
 * Fast single-query CTE path for ranking status toggles (`set_status`).
 */
export async function setRankingStatusFast(
  db: TxClient,
  activityId: string,
  teamNumber: number,
  status: EffectiveTeamStatus,
): Promise<{ params: RankingParams; states: ActivityTeamStateRecord[] }> {
  const res = await db.query<{
    activity: {
      id: string;
      rule_type: string;
      params: unknown;
      status: "open" | "finished";
    } | null;
    team: { number: number } | null;
    states: ActivityTeamStateRecord[];
  }>(
    `WITH act AS (
       SELECT id, rule_type, params, status
       FROM activities
       WHERE id = $1
       LIMIT 1
     ),
     tm AS (
       SELECT number FROM teams WHERE number = $2 LIMIT 1
     ),
     ups AS (
       INSERT INTO activity_team_state (activity_id, team_number, status, place)
       SELECT a.id, t.number, $3, NULL
       FROM act a
       CROSS JOIN tm t
       WHERE a.rule_type = 'ranking'
         AND a.status = 'open'
         AND (
           ($4::boolean = true AND $3 IN ('pitched', 'upcoming', 'absent'))
           OR ($4::boolean = false AND $3 IN ('present', 'absent'))
         )
       ON CONFLICT (activity_id, team_number) DO UPDATE
         SET status = EXCLUDED.status,
             place = CASE WHEN $5::boolean THEN activity_team_state.place ELSE NULL END
       RETURNING team_number, status, place, data
     ),
     other_states AS (
       SELECT team_number, status, place, data
       FROM activity_team_state
       WHERE activity_id = $1 AND team_number <> $2
     ),
     merged AS (
       SELECT team_number, status, place, data FROM other_states
       UNION ALL
       SELECT team_number, status, place, data FROM ups
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT row_to_json(tm) FROM tm) AS team,
       COALESCE((SELECT json_agg(m ORDER BY m.team_number ASC) FROM merged m), '[]'::json) AS states`,
    [
      activityId,
      teamNumber,
      status,
      // Pre-validate allowed modes cleanly in SQL using params check below; pass mode hints
      status === "pitched" || status === "upcoming" || status === "absent",
      status === "pitched" || status === "present",
    ],
  );

  const row = res.rows[0];
  const activity = row?.activity ?? null;
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "ranking") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the ranking rule.`,
    );
  }
  if (activity.status === "finished") {
    throw new MovementError(
      "ACTIVITY_FINISHED",
      409,
      "This activity is finished and read-only. Draft changes are blocked; use Corrections to adjust scores.",
    );
  }
  const parsedParams = rankingParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity ranking parameters are invalid.",
    );
  }
  if (!row?.team) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }
  if (!isAllowedStatusForMode(status, parsedParams.data.participation_default)) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Status "${status}" is not valid for this ranking activity.`,
    );
  }

  return {
    params: parsedParams.data,
    states: row?.states ?? [],
  };
}
