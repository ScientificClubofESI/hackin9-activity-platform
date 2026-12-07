import "server-only";
import { z } from "zod";
import { verifyOrganizerCached } from "@/lib/activities/organizersCache";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { getConfig } from "@/lib/config/loader";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError, mapPgError } from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  loadWheelSnapshotInTx,
  spinWheelInTx,
  type WheelSnapshot,
  type WheelSpinResult,
} from "./wheelState";

const spinSchema = z.object({
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
});

function getBaseDurationMinutes(): number {
  return getConfig().offers.presentation_slot.base_duration_minutes;
}

export async function getWheelSnapshot(): Promise<WheelSnapshot> {
  const baseMinutes = getBaseDurationMinutes();
  try {
    return await withPgQuery((db) => loadWheelSnapshotInTx(db, baseMinutes));
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function spinWheel(organizer: string): Promise<WheelSpinResult> {
  const parsed = spinSchema.safeParse({ organizer });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const baseMinutes = getBaseDurationMinutes();
  try {
    const organizerName = await verifyOrganizerCached(parsed.data.organizer);
    const result = await withPgTransaction((client) =>
      spinWheelInTx(client, {
        organizerName,
        baseMinutes,
      }),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("ranking_updated", {
      kind: "wheel_spin",
      slotNumber: result.slot.slotNumber,
      teamNumber: result.team.teamNumber,
    });
    void broadcastRealtimeEvent("activity_state_updated", {
      kind: "wheel_spin",
      slotNumber: result.slot.slotNumber,
      teamNumber: result.team.teamNumber,
    });

    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}
