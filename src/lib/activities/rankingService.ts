import "server-only";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import {
  createActivityMovements,
  finishActivity,
  getConfiguredEarnedCeiling,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { rankingParamsSchema } from "@/lib/config/schema";
import { computeRankingBatch, validateRankingCompletion } from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { verifyOrganizerCached } from "./organizersCache";
import {
  applyRankingDraftMutation,
  formatOrdinalPlace,
  isTeamParticipating,
  setRankingStatusFast,
  setTeamPitchStateInTx,
  type ActivityTeamStateRecord,
  type PitchMutationResult,
  type RankingDraftAction,
} from "./rankingState";

export async function mutateRankingDraftState(
  activityId: string,
  organizer: string,
  action: RankingDraftAction,
): Promise<{ states: ActivityTeamStateRecord[] }> {
  try {
    await verifyOrganizerCached(organizer);

    const result =
      action.type === "set_status"
        ? await withPgQuery((db) =>
            setRankingStatusFast(db, activityId, action.teamNumber, action.status),
          )
        : await withPgTransaction((client) =>
            applyRankingDraftMutation(client, activityId, action),
          );

    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });

    return { states: result.states };
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function setTeamPitchState(
  activityId: string,
  teamNumber: number,
  state: { pitched: boolean; place: number | null },
  organizer: string,
): Promise<PitchMutationResult> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(organizer);
    const result = await withPgTransaction((tx) =>
      setTeamPitchStateInTx(tx, activityId, teamNumber, state, verifiedOrganizer, {
        ceilingOverride: getConfiguredEarnedCeiling(),
      }),
    );

    invalidateScoreCaches([teamNumber]);
    void broadcastRealtimeEvent("ranking_updated", {
      activityId,
      teamNumber,
    });
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
      teamNumber,
    });

    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function closeRankingActivity(
  activityId: string,
  organizer: string,
): Promise<{ activityId: string; finishedAt: string }> {
  try {
    await verifyOrganizerCached(organizer);
    await withPgQuery(async (db) => {
      const res = await db.query<{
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
      const activity = res.rows[0];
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
      const parsedParams = rankingParamsSchema.safeParse(activity.params);
      if (
        !parsedParams.success ||
        parsedParams.data.participation_default !== "absent"
      ) {
        throw new MovementError(
          "VALIDATION",
          400,
          "Only live pitch ranking activities can be closed without batch finish.",
        );
      }
      if (activity.status === "finished") {
        throw new MovementError(
          "ACTIVITY_FINISHED",
          409,
          "This activity is already closed.",
        );
      }
    });

    const finished = await finishActivity(activityId);
    invalidateScoreCaches();
    void broadcastRealtimeEvent("ranking_updated", {
      activityId,
      status: "finished",
    });
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
      status: "finished",
    });

    return {
      activityId,
      finishedAt: finished.finished_at,
    };
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function commitRankingActivity(
  activityId: string,
  organizer: string,
): Promise<{
  activityId: string;
  finishedAt: string;
  recordedCount: number;
}> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(organizer);
    const snapshot = await withPgQuery(async (db) => {
      const res = await db.query<{
        activity: {
          id: string;
          rule_type: string;
          params: unknown;
          status: "open" | "finished";
        } | null;
        team_numbers: number[];
        states: ActivityTeamStateRecord[];
      }>(
        `WITH act AS (
           SELECT id, rule_type, params, status
           FROM activities WHERE id = $1 LIMIT 1
         ),
         tm AS (
           SELECT COALESCE(json_agg(number ORDER BY number ASC), '[]'::json) AS rows
           FROM teams
         ),
         st AS (
           SELECT COALESCE(json_agg(s), '[]'::json) AS rows
           FROM (
             SELECT team_number, status, place, data
             FROM activity_team_state
             WHERE activity_id = $1
           ) s
         )
         SELECT
           (SELECT row_to_json(act) FROM act) AS activity,
           (SELECT rows FROM tm) AS team_numbers,
           (SELECT rows FROM st) AS states`,
        [activityId],
      );

      const raw = res.rows[0];
      const activity = raw?.activity ?? null;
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
          "This activity is already finished.",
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
          "Live pitch ranking activities update points immediately and cannot use batch finish.",
        );
      }

      return {
        organizer: verifiedOrganizer,
        params: parsedParams.data,
        teamNumbers: (raw?.team_numbers ?? []).map((n) => Number(n)),
        states: raw?.states ?? [],
      };
    });

    const stateByTeam = new Map(
      snapshot.states.map((s) => [Number(s.team_number), s]),
    );

    const teamInputs = snapshot.teamNumbers.map((teamNumber) => {
      const state = stateByTeam.get(teamNumber);
      const participating = isTeamParticipating(
        state?.status,
        snapshot.params.participation_default,
      );
      return {
        teamNumber,
        participating,
        place: participating ? (state?.place ?? null) : null,
      };
    });

    const completion = validateRankingCompletion(snapshot.params, teamInputs);
    if (!completion.ready) {
      const missingText = completion.missingPlaces
        .map((p) => formatOrdinalPlace(p))
        .join(", ");
      throw new MovementError(
        "VALIDATION",
        409,
        `Assign all podium places before finishing (missing: ${missingText}).`,
      );
    }

    const batch = computeRankingBatch(snapshot.params, teamInputs);
    let recordedCount = 0;

    if (batch.length > 0) {
      const movementResult = await createActivityMovements(
        activityId,
        batch.map((entry) => ({
          teamNumber: entry.teamNumber,
          points: entry.points,
          result: entry.detail,
        })),
        snapshot.organizer,
      );
      recordedCount = movementResult.recorded.filter(
        (r) => r.movementId !== null,
      ).length;
    }

    const finished = await finishActivity(activityId);

    invalidateScoreCaches();
    void broadcastRealtimeEvent("ranking_updated", {
      activityId,
      status: "finished",
    });

    return {
      activityId,
      finishedAt: finished.finished_at,
      recordedCount,
    };
  } catch (err) {
    throw mapPgError(err);
  }
}
