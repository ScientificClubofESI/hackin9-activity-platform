import "server-only";
import { withPgQuery } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import {
  createActivityMovements,
  finishActivity,
  getConfiguredEarnedCeiling,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  cancelCheckinValidationFast,
  loadCheckinSnapshotFast,
  validateCheckinMemberFast,
  type CheckinMutationSnapshot,
  type CheckinSnapshot,
} from "./checkinState";
import { verifyOrganizerCached } from "./organizersCache";

export async function getCheckinStandings(
  activityId: string,
): Promise<CheckinSnapshot> {
  try {
    return await withPgQuery((db) =>
      loadCheckinSnapshotFast(db, activityId, {
        ceilingOverride: getConfiguredEarnedCeiling(),
      }),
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
): Promise<CheckinMutationSnapshot> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(organizer);
    const snapshot = await withPgQuery((db) =>
      validateCheckinMemberFast(
        db,
        activityId,
        teamNumber,
        memberId,
        verifiedOrganizer,
      ),
    );

    void broadcastRealtimeEvent("activity_state_updated", {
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
): Promise<CheckinMutationSnapshot> {
  try {
    await verifyOrganizerCached(organizer);
    const snapshot = await withPgQuery((db) =>
      cancelCheckinValidationFast(db, activityId, validationId),
    );

    void broadcastRealtimeEvent("activity_state_updated", {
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
    const verifiedOrganizer = await verifyOrganizerCached(organizer);
    const snapshot = await withPgQuery((db) =>
      loadCheckinSnapshotFast(db, activityId, {
        ceilingOverride: getConfiguredEarnedCeiling(),
      }),
    );

    if (snapshot.activity.status === "finished") {
      throw new MovementError(
        "ACTIVITY_FINISHED",
        409,
        "This check-in activity is already finished.",
      );
    }

    const entries = snapshot.standings
      .filter(
        (team) =>
          team.validatedCount >=
          snapshot.activity.params.min_validated_members,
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
        verifiedOrganizer,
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
