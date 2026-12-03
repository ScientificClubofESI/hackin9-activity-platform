import "server-only";
import { withPgTransaction } from "@/lib/db/pg";
import {
  createActivityMovements,
  finishActivity,
  MovementError,
  mapPgError,
} from "@/lib/movements";
import { computeCappedCounter } from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  loadCounterSnapshot,
  setCounterDraftInTx,
  type CounterSnapshot,
} from "./counterState";
import { requireOrganizerInTx } from "./requireOrganizer";

export async function getCounterSnapshot(
  activityId: string,
): Promise<CounterSnapshot> {
  try {
    return await withPgTransaction((client) =>
      loadCounterSnapshot(client, activityId),
    );
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function updateCounterDraft(
  activityId: string,
  teamNumber: number,
  count: number,
  organizer: string,
): Promise<CounterSnapshot> {
  try {
    const snapshot = await withPgTransaction(async (client) => {
      await requireOrganizerInTx(client, organizer);
      return setCounterDraftInTx(client, activityId, teamNumber, count);
    });

    await broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });

    return snapshot;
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
    const context = await withPgTransaction(async (client) => {
      const verifiedOrganizer = await requireOrganizerInTx(client, organizer);
      const snapshot = await loadCounterSnapshot(client, activityId);

      if (snapshot.activity.status === "finished") {
        throw new MovementError(
          "ACTIVITY_FINISHED",
          409,
          "This activity is already finished.",
        );
      }

      return { verifiedOrganizer, snapshot };
    });

    const entries = context.snapshot.rows
      .filter((row) => row.count >= 1)
      .map((row) => {
        const computed = computeCappedCounter(
          context.snapshot.activity.params,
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
