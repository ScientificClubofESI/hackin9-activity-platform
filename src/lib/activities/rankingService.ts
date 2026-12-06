import "server-only";
import { withPgTransaction } from "@/lib/db/pg";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { getConfiguredEarnedCeiling, mapPgError } from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { verifyOrganizerCached } from "./organizersCache";
import {
  mutateRankingLiveInTx,
  setTeamPitchStateInTx,
  type LiveRankingMutationResult,
  type PitchMutationResult,
  type RankingDraftAction,
} from "./rankingState";

export async function mutateRankingDraftState(
  activityId: string,
  organizer: string,
  action: RankingDraftAction,
): Promise<LiveRankingMutationResult> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(organizer);

    const result = await withPgTransaction((client) =>
      mutateRankingLiveInTx(
        client,
        activityId,
        action,
        verifiedOrganizer,
        { ceilingOverride: getConfiguredEarnedCeiling() },
      ),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("ranking_updated", {
      activityId,
    });
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });

    return result;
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
