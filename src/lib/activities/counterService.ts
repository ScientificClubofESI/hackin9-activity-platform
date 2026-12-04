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
  loadCounterSnapshotFast,
  setTeamTargetDigitsInTx,
  type CounterMutationResult,
  type CounterSnapshot,
} from "./counterState";
import { verifyOrganizerCached } from "./organizersCache";

export async function getCounterSnapshot(
  activityId: string,
): Promise<CounterSnapshot> {
  try {
    return await withPgQuery((db) =>
      loadCounterSnapshotFast(db, activityId, {
        ceilingOverride: getConfiguredEarnedCeiling(),
      }),
    );
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function setTeamTargetDigits(
  activityId: string,
  teamNumber: number,
  targetTeam: number | null,
  count: number,
  organizer: string,
): Promise<CounterMutationResult> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(organizer);
    const result = await withPgTransaction((tx) =>
      setTeamTargetDigitsInTx(
        tx,
        activityId,
        teamNumber,
        targetTeam,
        count,
        verifiedOrganizer,
        { ceilingOverride: getConfiguredEarnedCeiling() },
      ),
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

export async function closeCounterActivity(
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
      loadCounterSnapshotFast(db, activityId, {
        ceilingOverride: getConfiguredEarnedCeiling(),
      }),
    );

    if (snapshot.activity.status === "finished") {
      throw new MovementError(
        "ACTIVITY_FINISHED",
        409,
        "This activity is already closed.",
      );
    }

    // Points are already recorded live per digit change; closing only freezes editing
    // and sets status = 'finished' without creating duplicate movements.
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
      recordedCount: snapshot.rows.filter((r) => r.totalDigits >= 1).length,
    };
  } catch (err) {
    throw mapPgError(err);
  }
}
