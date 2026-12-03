import "server-only";
import { withPgTransaction } from "@/lib/db/pg";
import {
  createActivityMovements,
  finishActivity,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { requireOrganizerInTx } from "./requireOrganizer";
import { rankingParamsSchema } from "@/lib/config/schema";
import { computeRankingBatch, validateRankingCompletion } from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  applyRankingDraftMutation,
  formatOrdinalPlace,
  isTeamParticipating,
  type ActivityTeamStateRecord,
  type RankingDraftAction,
} from "./rankingState";

export async function mutateRankingDraftState(
  activityId: string,
  organizer: string,
  action: RankingDraftAction,
): Promise<{ states: ActivityTeamStateRecord[] }> {
  try {
    const result = await withPgTransaction(async (client) => {
      await requireOrganizerInTx(client, organizer);
      return applyRankingDraftMutation(client, activityId, action);
    });

    await broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });

    return { states: result.states };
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
    const snapshot = await withPgTransaction(async (client) => {
      const verifiedOrganizer = await requireOrganizerInTx(client, organizer);

      const actRes = await client.query<{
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

      const teamsRes = await client.query<{ number: number }>(
        `SELECT number FROM teams ORDER BY number ASC`,
      );
      const statesRes = await client.query<ActivityTeamStateRecord>(
        `SELECT team_number, status, place, data
         FROM activity_team_state
         WHERE activity_id = $1`,
        [activityId],
      );

      return {
        organizer: verifiedOrganizer,
        params: parsedParams.data,
        teamNumbers: teamsRes.rows.map((t) => t.number),
        states: statesRes.rows,
      };
    });

    const stateByTeam = new Map(
      snapshot.states.map((s) => [s.team_number, s]),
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
      recordedCount = movementResult.recorded.filter((r) => r.movementId !== null).length;
    }

    const finished = await finishActivity(activityId);

    await broadcastRealtimeEvent("ranking_updated", {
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
