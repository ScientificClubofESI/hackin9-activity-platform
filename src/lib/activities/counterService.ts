import "server-only";
import { withPgQuery } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import {
  createActivityMovements,
  finishActivity,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { computeCappedCounter } from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  loadCounterSnapshotFast,
  setCounterDraftFast,
  type CounterSnapshot,
  type CounterTeamRow,
} from "./counterState";
import { verifyOrganizerCached } from "./organizersCache";

export async function getCounterSnapshot(
  activityId: string,
): Promise<CounterSnapshot> {
  try {
    return await withPgQuery((db) => loadCounterSnapshotFast(db, activityId));
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function updateCounterDraft(
  activityId: string,
  teamNumber: number,
  count: number,
  organizer: string,
): Promise<{
  updatedRow: CounterTeamRow;
  count: number;
  teamNumber: number;
}> {
  try {
    await verifyOrganizerCached(organizer);
    const updated = await withPgQuery((db) =>
      setCounterDraftFast(db, activityId, teamNumber, count),
    );

    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
      teamNumber,
    });

    return updated;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function commitCounterActivity(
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
      loadCounterSnapshotFast(db, activityId),
    );

    if (snapshot.activity.status === "finished") {
      throw new MovementError(
        "ACTIVITY_FINISHED",
        409,
        "This activity is already finished.",
      );
    }

    const entries = snapshot.rows
      .filter((row) => row.count >= 1)
      .map((row) => {
        const computed = computeCappedCounter(
          snapshot.activity.params,
          row.count,
        );
        return {
          teamNumber: row.teamNumber,
          points: computed.value,
          result: computed.detail,
        };
      })
      .filter((entry) => entry.points !== 0);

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
