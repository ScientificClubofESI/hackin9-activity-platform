import "server-only";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { getConfiguredEarnedCeiling, mapPgError } from "@/lib/movements";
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
