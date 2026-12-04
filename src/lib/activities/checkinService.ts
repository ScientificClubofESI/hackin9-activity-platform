import "server-only";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import {
  finishActivity,
  getConfiguredEarnedCeiling,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  cancelCheckinValidationLiveInTx,
  loadCheckinSnapshotFast,
  validateCheckinMemberLiveInTx,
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
    const snapshot = await withPgTransaction((tx) =>
      validateCheckinMemberLiveInTx(
        tx,
        activityId,
        teamNumber,
        memberId,
        verifiedOrganizer,
        { ceilingOverride: getConfiguredEarnedCeiling() },
      ),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });
    void broadcastRealtimeEvent("ranking_updated", {
      activityId,
      teamNumber,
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
    const verifiedOrganizer = await verifyOrganizerCached(organizer);
    const snapshot = await withPgTransaction((tx) =>
      cancelCheckinValidationLiveInTx(
        tx,
        activityId,
        validationId,
        verifiedOrganizer,
        { ceilingOverride: getConfiguredEarnedCeiling() },
      ),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });
    void broadcastRealtimeEvent("ranking_updated", {
      activityId,
    });

    return snapshot;
  } catch (err) {
    throw mapPgError(err);
  }
}

/**
 * Closes a check-in activity to freeze further member validation/cancellation.
 * Points are already synchronized live per validation/cancellation, so closing
 * MUST NOT create, modify, or recalculate point_movements.
 */
export async function commitCheckinActivity(
  activityId: string,
  organizer: string,
): Promise<{
  activityId: string;
  finishedAt: string;
  recordedCount: number;
}> {
  try {
    await verifyOrganizerCached(organizer);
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

    const finished = await finishActivity(activityId);
    const recordedCount = snapshot.standings.filter(
      (team) => team.validatedCount >= snapshot.activity.params.min_validated_members,
    ).length;

    invalidateScoreCaches();
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
      status: "finished",
    });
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
