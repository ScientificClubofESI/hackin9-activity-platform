import { formatTeamLabel } from "@/lib/formatters";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { syncTeamActivityMovementInTx } from "@/lib/movements/liveSync";
import { buildRuleSnapshot } from "@/lib/movements/snapshot";
import { rankingParamsSchema } from "@/lib/config/schema";
import {
  computeRanking,
  computeRankingBatch,
  type RankingParams,
} from "@/lib/rules";
import { toSafeInt } from "@/lib/validation/ids";

export type ParticipationDefault = RankingParams["participation_default"];
export type EffectiveTeamStatus = "upcoming" | "pitched" | "present" | "absent";

export interface PitchTeamRow {
  teamNumber: number;
  teamName: string;
  status: "upcoming" | "pitched";
  place: number | null;
  points: number;
  computedPoints?: number;
  capped?: boolean;
  ceilingReached?: boolean;
  totalHp: number;
}

export interface PitchMutationResult {
  updatedRow: PitchTeamRow;
  activityStatus: "open" | "finished";
}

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
  if (participationDefault === "absent") {
    // Legacy 'absent' rows in pitch mode are treated as 'upcoming' without migration.
    return rawStatus === "pitched" || rawStatus === "scored"
      ? "pitched"
      : "upcoming";
  }

  if (!rawStatus) {
    return "present";
  }
  if (rawStatus === "scored") {
    return "present";
  }
  if (rawStatus === "present" || rawStatus === "absent") {
    return rawStatus;
  }
  return "present";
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
    return status === "upcoming" || status === "pitched";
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
  if (params.participation_default === "absent") {
    throw new MovementError(
      "VALIDATION",
      400,
      "Live pitch ranking activities do not use draft mutations.",
    );
  }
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
  if (parsedParams.data.participation_default === "absent") {
    throw new MovementError(
      "VALIDATION",
      400,
      "Live pitch ranking activities do not use draft mutations.",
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

interface ActiveRankingMovementRow {
  id: number | string;
  team_number: number | string;
  points: number | string;
  result: unknown;
}

/**
 * Atomically updates a team's live pitch state (Upcoming / Pitched / Place) AND
 * live HP movement in ONE transaction for `participation_default === "absent"` (Shark Tank Pitch).
 *
 * - Locks the activity row first (`FOR UPDATE`) to serialize podium place checks across concurrent organizers.
 * - Locks the team row (`FOR UPDATE`), then reads/locks any active movement row.
 * - Computes points strictly server-side from `activity.params`.
 * - Enforces place uniqueness (refusing with the current holder team name) and refuses places for non-pitched teams.
 * - Uses `status = 'cancelled'` + `replaces_id` chaining when updating points, cancels without insert on Undo,
 *   and treats identical state transitions as a no-op without touching `point_movements`.
 * - Updates `activity_team_state` (status, place) in the same transaction and reads updated `team_totals`.
 */
export async function setTeamPitchStateInTx(
  tx: TxClient,
  activityId: string,
  teamNumber: number,
  input: { pitched: boolean; place: number | null },
  organizerName: string,
  options?: { ceilingOverride?: number | null },
): Promise<PitchMutationResult> {
  // 1. Lock the activity row first so place assignments serialize cleanly across teams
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
      "This activity is closed and read-only. Use Corrections to adjust scores.",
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
  if (params.participation_default !== "absent") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use live pitch mode.`,
    );
  }

  const requestedPlace = input.place ?? null;
  if (!input.pitched && requestedPlace !== null) {
    throw new MovementError(
      "VALIDATION",
      409,
      "A team cannot hold a place without being pitched.",
    );
  }

  const targetPlace = input.pitched ? requestedPlace : null;
  const maxPlace = params.podium_points.length;
  if (
    targetPlace !== null &&
    (!Number.isInteger(targetPlace) || targetPlace < 1 || targetPlace > maxPlace)
  ) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Place must be between 1 and ${maxPlace}.`,
    );
  }

  // 2. Lock the target team row
  const teamRes = await tx.query<{ number: number | string; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 FOR UPDATE`,
    [teamNumber],
  );
  const team = teamRes.rows[0];
  if (!team) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }
  const canonicalTeamNumber = toSafeInt(team.number);

  // 3. Enforce unique podium place before changing movements or state
  if (targetPlace !== null) {
    const holderRes = await tx.query<{
      team_number: number | string;
      status: string | null;
    }>(
      `SELECT team_number, status
       FROM activity_team_state
       WHERE activity_id = $1 AND place = $2 AND team_number <> $3
       LIMIT 1`,
      [activity.id, targetPlace, canonicalTeamNumber],
    );
    const holderRow = holderRes.rows[0];
    if (
      holderRow &&
      getEffectiveTeamStatus(holderRow.status, "absent") === "pitched"
    ) {
      const holderNum = toSafeInt(holderRow.team_number);
      const holderTeamRes = await tx.query<{
        number: number | string;
        name: string;
      }>(`SELECT number, name FROM teams WHERE number = $1 LIMIT 1`, [
        holderNum,
      ]);
      const holderLabel = holderTeamRes.rows[0]
        ? formatTeamLabel(
            toSafeInt(holderTeamRes.rows[0].number),
            holderTeamRes.rows[0].name,
          )
        : `Team ${holderNum}`;
      throw new MovementError(
        "VALIDATION",
        409,
        `${formatOrdinalPlace(targetPlace)} place is already assigned to ${holderLabel}.`,
      );
    }
  }

  // 4. Read & lock active movement + current activity_team_state
  const activeRes = await tx.query<ActiveRankingMovementRow>(
    `SELECT id, team_number, points, result
     FROM point_movements
     WHERE activity_id = $1 AND team_number = $2 AND kind = 'activity' AND status = 'active'
     LIMIT 1
     FOR UPDATE`,
    [activity.id, canonicalTeamNumber],
  );
  const activeMov = activeRes.rows[0] ?? null;

  const stateRes = await tx.query<{
    status: string | null;
    place: number | null;
  }>(
    `SELECT status, place
     FROM activity_team_state
     WHERE activity_id = $1 AND team_number = $2
     LIMIT 1`,
    [activity.id, canonicalTeamNumber],
  );
  const currentStateRow = stateRes.rows[0] ?? null;

  const currentStatus = getEffectiveTeamStatus(
    currentStateRow?.status ?? (activeMov ? "pitched" : null),
    "absent",
  );
  const rawResult =
    activeMov?.result && typeof activeMov.result === "object"
      ? (activeMov.result as { place?: unknown })
      : null;
  const currentPlace =
    currentStatus === "pitched"
      ? (currentStateRow?.place ??
        (typeof rawResult?.place === "number" ? rawResult.place : null))
      : null;
  const currentPoints = activeMov ? toSafeInt(activeMov.points) : 0;

  const targetStatus: "upcoming" | "pitched" = input.pitched
    ? "pitched"
    : "upcoming";
  const computed = computeRanking(params, {
    participated: input.pitched,
    place: targetPlace,
  });
  const computedPoints = input.pitched ? computed.value : 0;
  const baseResultPayload = input.pitched
    ? {
        status: "pitched",
        participated: true,
        place: targetPlace,
        tier: targetPlace !== null ? "podium" : "participation",
      }
    : {};

  const ruleSnapshot = buildRuleSnapshot("ranking", params);
  const { decision, storedPoints: targetPoints } =
    await syncTeamActivityMovementInTx(tx, {
      activityId: activity.id,
      teamNumber: canonicalTeamNumber,
      computedPoints,
      result: baseResultPayload,
      ruleSnapshot,
      organizerName,
      ceilingOverride: options?.ceilingOverride,
      activeMovement: activeMov,
      replaceIfResultDiffers: (existing, next) =>
        (existing.place ?? null) !== (next.place ?? null),
    });

  const stateUnchanged =
    currentStatus === targetStatus &&
    currentPlace === targetPlace &&
    currentStateRow?.status === targetStatus &&
    !decision.ceilingCapped;

  if (!stateUnchanged || decision.ceilingCapped || currentPoints !== targetPoints) {
    const atsData =
      input.pitched && decision.ceilingCapped ? decision.result : {};
    await tx.query(
      `INSERT INTO activity_team_state (activity_id, team_number, status, place, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (activity_id, team_number) DO UPDATE
         SET status = EXCLUDED.status,
             place = EXCLUDED.place,
             data = EXCLUDED.data`,
      [
        activity.id,
        canonicalTeamNumber,
        targetStatus,
        input.pitched ? targetPlace : null,
        JSON.stringify(atsData),
      ],
    );
  }

  // 5. Read live team total from team_totals
  const totalRes = await tx.query<{ total: number | string }>(
    `SELECT total FROM team_totals WHERE team_number = $1 LIMIT 1`,
    [canonicalTeamNumber],
  );
  const totalHp =
    totalRes.rows[0] !== undefined
      ? toSafeInt(totalRes.rows[0].total)
      : targetPoints;

  return {
    updatedRow: {
      teamNumber: canonicalTeamNumber,
      teamName: team.name,
      status: targetStatus,
      place: targetPlace,
      points: targetPoints,
      computedPoints,
      capped: decision.ceilingCapped,
      ceilingReached: decision.ceilingReached,
      totalHp,
    },
    activityStatus: activity.status,
  };
}

export interface LiveRankingMutationResult {
  states: ActivityTeamStateRecord[];
  activeMovements: Array<{
    team_number: number;
    points: number;
    result: Record<string, unknown>;
    entered_by: string;
  }>;
  teamTotals: Array<{ team_number: number; total: number }>;
  earnedCeiling: number | null;
}

/**
 * Applies a ranking change for `participation_default === "present"` activities
 * (e.g. Random Object Game) AND synchronizes live `point_movements`, earned
 * ceiling caps, `replaces_id` chains, and `activity_team_state` in ONE transaction.
 */
export async function mutateRankingLiveInTx(
  tx: TxClient,
  activityId: string,
  action: RankingDraftAction,
  organizerName: string,
  options?: { ceilingOverride?: number | null },
): Promise<LiveRankingMutationResult> {
  const { params, states } = await applyRankingDraftMutation(
    tx,
    activityId,
    action,
  );

  const teamsRes = await tx.query<{ number: number | string }>(
    `SELECT number FROM teams ORDER BY number ASC FOR UPDATE`,
  );
  const teamNumbers = teamsRes.rows.map((r) => toSafeInt(r.number));

  const activeMovRes = await tx.query<{
    id: number | string;
    team_number: number | string;
    points: number | string;
    result: unknown;
  }>(
    `SELECT id, team_number, points, result
     FROM point_movements
     WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'
     FOR UPDATE`,
    [activityId],
  );
  const activeMovByTeam = new Map(
    activeMovRes.rows.map((m) => [toSafeInt(m.team_number), m]),
  );

  const stateByTeam = new Map(
    states.map((s) => [toSafeInt(s.team_number), s]),
  );
  const batchInputs = teamNumbers.map((num) => {
    const st = stateByTeam.get(num);
    const participating = isTeamParticipating(
      st?.status,
      params.participation_default,
    );
    return {
      teamNumber: num,
      participating,
      place: participating ? (st?.place ?? null) : null,
    };
  });

  const batch = computeRankingBatch(params, batchInputs);
  const ruleSnapshot = buildRuleSnapshot("ranking", params);
  const ceilingOverride = options?.ceilingOverride ?? null;

  for (const entry of batch) {
    const existingMov = activeMovByTeam.get(entry.teamNumber) ?? null;
    const { decision } = await syncTeamActivityMovementInTx(tx, {
      activityId,
      teamNumber: entry.teamNumber,
      computedPoints: entry.participating ? entry.points : 0,
      result: entry.detail,
      ruleSnapshot,
      organizerName,
      ceilingOverride,
      activeMovement: existingMov,
      replaceIfResultDiffers: (existing, next) =>
        (existing.place ?? null) !== (next.place ?? null) ||
        existing.tier !== next.tier ||
        Boolean(existing.participated) !== Boolean(next.participated) ||
        Boolean(existing.ceilingCapped) !== Boolean(next.ceilingCapped),
    });

    const canonicalStatus = entry.participating ? "present" : "absent";
    const atsData =
      entry.participating && decision.ceilingCapped ? decision.result : {};
    await tx.query(
      `INSERT INTO activity_team_state (activity_id, team_number, status, place, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (activity_id, team_number) DO UPDATE
         SET status = EXCLUDED.status,
             place = EXCLUDED.place,
             data = EXCLUDED.data`,
      [
        activityId,
        entry.teamNumber,
        canonicalStatus,
        entry.participating ? entry.place : null,
        JSON.stringify(atsData),
      ],
    );
  }

  const [freshStates, freshMovRes, totalsRes] = await Promise.all([
    fetchActivityTeamStates(tx, activityId),
    tx.query<{
      team_number: number | string;
      points: number | string;
      result: unknown;
      entered_by: string;
    }>(
      `SELECT team_number, points, result, entered_by
       FROM point_movements
       WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'
       ORDER BY team_number ASC`,
      [activityId],
    ),
    tx.query<{ team_number: number | string; total: number | string }>(
      `SELECT team_number, total FROM team_totals`,
    ),
  ]);

  return {
    states: freshStates,
    activeMovements: freshMovRes.rows.map((m) => ({
      team_number: toSafeInt(m.team_number),
      points: toSafeInt(m.points),
      result:
        m.result && typeof m.result === "object" && !Array.isArray(m.result)
          ? (m.result as Record<string, unknown>)
          : {},
      entered_by: m.entered_by,
    })),
    teamTotals: totalsRes.rows.map((t) => ({
      team_number: toSafeInt(t.team_number),
      total: toSafeInt(t.total),
    })),
    earnedCeiling: ceilingOverride,
  };
}
