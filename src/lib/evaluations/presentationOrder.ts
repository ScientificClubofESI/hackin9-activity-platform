import { formatOrdinalPlace } from "@/lib/activities/rankingState";
import { formatGrantedTime } from "@/lib/evaluations/validation";
import { formatSlotStartTime } from "@/lib/purchases/formatters";
import { toSafeInt } from "@/lib/validation/ids";

export interface RawSlotOrderRow {
  number: number | string;
  start_time: string;
  team_number: number | string | null;
  origin: "purchase" | "draw" | null;
}

export interface TeamPresentationOrder {
  position: number;
  ordinal: string;
  totalSlots: number;
  slotNumber: number;
  startTime: string;
  origin: "purchase" | "draw" | null;
  status: "upcoming" | "current" | "finished";
  extraSeconds: number;
  grantedTimeLabel: string;
}

export interface ResolvePresentationOrderInput {
  teamNumber: number;
  slots: RawSlotOrderRow[];
  baseDurationMinutes: number;
  presentation?: {
    status?: "upcoming" | "current" | "finished" | null;
    extra_seconds?: number | string | null;
  } | null;
}

/**
 * Resolves a single team's presentation order from the canonical `slots` table
 * using the exact ordering rule shared by the organizer presentation overview
 * and order wheel (`start_time ASC, slot number ASC`).
 * Returns `null` when no slot has been assigned to the team yet.
 */
export function resolveTeamPresentationOrder(
  input: ResolvePresentationOrderInput,
): TeamPresentationOrder | null {
  if (!input.slots || input.slots.length === 0) {
    return null;
  }

  const sorted = input.slots
    .map((s) => ({
      slotNumber: toSafeInt(s.number),
      startTime: formatSlotStartTime(s.start_time),
      teamNumber: s.team_number !== null ? toSafeInt(s.team_number) : null,
      origin: s.origin,
    }))
    .sort((a, b) => {
      const cmp = a.startTime.localeCompare(b.startTime);
      if (cmp !== 0) return cmp;
      return a.slotNumber - b.slotNumber;
    });

  const idx = sorted.findIndex((s) => s.teamNumber === input.teamNumber);
  if (idx < 0) {
    return null;
  }

  const slot = sorted[idx];
  const position = idx + 1;
  const extraSeconds =
    input.presentation?.extra_seconds != null
      ? toSafeInt(input.presentation.extra_seconds)
      : 0;
  const status = input.presentation?.status ?? "upcoming";

  return {
    position,
    ordinal: formatOrdinalPlace(position),
    totalSlots: sorted.length,
    slotNumber: slot.slotNumber,
    startTime: slot.startTime,
    origin: slot.origin,
    status,
    extraSeconds,
    grantedTimeLabel: formatGrantedTime(input.baseDurationMinutes, extraSeconds),
  };
}
