import "server-only";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { getConfiguredEarnedCeiling, mapPgError } from "@/lib/movements";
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
