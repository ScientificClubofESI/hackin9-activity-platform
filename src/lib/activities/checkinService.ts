import "server-only";
import { withPgTransaction } from "@/lib/db/pg";
import {
  createActivityMovements,
  finishActivity,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  cancelCheckinValidationInTx,
  loadCheckinSnapshot,
  validateCheckinMemberInTx,
  type CheckinSnapshot,
} from "./checkinState";
import { requireOrganizerInTx } from "./requireOrganizer";

export async function getCheckinStandings(
  activityId: string,
): Promise<CheckinSnapshot> {
  try {
    return await withPgTransaction((client) =>
      loadCheckinSnapshot(client, activityId),
    );
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function validateCheckinMember(
  activityId: string,
  teamNumber: number,
  memberId: number,
  organizer: string,
): Promise<CheckinSnapshot> {
  try {
    const snapshot = await withPgTransaction(async (client) => {
      const verifiedOrganizer = await requireOrganizerInTx(client, organizer);
      await validateCheckinMemberInTx(
        client,
        activityId,
        teamNumber,
        memberId,
        verifiedOrganizer,
      );
      return loadCheckinSnapshot(client, activityId);
    });

    await broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });

    return snapshot;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function cancelCheckinValidation(
  activityId: string,
  validationId: number,
  organizer: string,
): Promise<CheckinSnapshot> {
  try {
    const snapshot = await withPgTransaction(async (client) => {
      await requireOrganizerInTx(client, organizer);
      await cancelCheckinValidationInTx(client, activityId, validationId);
      return loadCheckinSnapshot(client, activityId);
    });

    await broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });

    return snapshot;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function commitCheckinActivity(
  activityId: string,
  organizer: string,
): Promise<{
  activityId: string;
  finishedAt: string;
  recordedCount: number;
}> {
  try {
    const context = await withPgTransaction(async (client) => {
      const verifiedOrganizer = await requireOrganizerInTx(client, organizer);
      const snapshot = await loadCheckinSnapshot(client, activityId);

      if (snapshot.activity.status === "finished") {
        throw new MovementError(
          "ACTIVITY_FINISHED",
          409,
          "This check-in activity is already finished.",
        );
      }

      return { verifiedOrganizer, snapshot };
    });

    const entries = context.snapshot.standings
      .filter(
        (team) =>
          team.validatedCount >=
          context.snapshot.activity.params.min_validated_members,
      )
      .map((team) => ({
        teamNumber: team.teamNumber,
        points: team.points,
        result: {
          validatedCount: team.validatedCount,
          totalMembers: team.totalMembers,
          status: team.status,
          completionTime: team.completionTime,
          bonusRank: team.bonusRank,
          participationPoints: team.participationPoints,
          bonusPoints: team.bonusPoints,
        },
      }));

    let recordedCount = 0;
    if (entries.length > 0) {
      const movementResult = await createActivityMovements(
        activityId,
        entries,
        context.verifiedOrganizer,
      );
      recordedCount = movementResult.recorded.filter(
        (r) => r.movementId !== null,
      ).length;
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
