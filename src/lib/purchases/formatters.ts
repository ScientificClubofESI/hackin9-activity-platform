/**
 * Formats a positive duration in seconds cleanly for English UI copy.
 * Examples: 30 -> "30 s", 60 -> "1 min", 90 -> "1 min 30 s", 720 -> "12 min".
 */
export function formatDurationText(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  if (mins === 0) {
    return `${secs} s`;
  }
  if (secs === 0) {
    return `${mins} min`;
  }
  return `${mins} min ${secs} s`;
}

/**
 * Formats an added duration in seconds cleanly for English UI copy.
 * Examples: 0 -> "None", 30 -> "+30 s", 60 -> "+1 min", 90 -> "+1 min 30 s", 120 -> "+2 min".
 */
export function formatExtraTimeDuration(addedSeconds: number): string {
  if (!Number.isFinite(addedSeconds) || addedSeconds <= 0) {
    return "None";
  }
  return `+${formatDurationText(addedSeconds)}`;
}

/**
 * Formats a database `time` value ("10:00:00" or "10:00") as "HH:MM".
 */
export function formatSlotStartTime(timeValue: string | null | undefined): string {
  if (!timeValue) return "—";
  const match = /^(\d{2}:\d{2})/.exec(timeValue.trim());
  return match ? match[1] : timeValue;
}

/**
 * Formats a ledger/history title consistently across team history and corrections.
 */
export function formatMovementDisplayTitle(
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual",
  title: string | null | undefined,
  result: Record<string, unknown> | null | undefined,
): string {
  if (kind === "slot_purchase") {
    const slotNumber =
      result && typeof result.slotNumber === "number" ? result.slotNumber : null;
    if (slotNumber !== null) {
      return `Slot purchase: slot ${slotNumber}`;
    }
    return "Slot purchase";
  }

  if (kind === "time_purchase") {
    const addedSeconds =
      result && typeof result.addedSeconds === "number"
        ? result.addedSeconds
        : null;
    if (addedSeconds !== null && addedSeconds > 0) {
      return `Extra time: ${formatExtraTimeDuration(addedSeconds)}`;
    }
    return "Extra time";
  }

  if (kind === "transfer") {
    const relatedTeamNumber =
      result && typeof result.relatedTeamNumber === "number"
        ? result.relatedTeamNumber
        : null;
    const relatedTeamName =
      result && typeof result.relatedTeamName === "string"
        ? result.relatedTeamName
        : null;
    const digitPosition =
      result && typeof result.digitPosition === "number"
        ? result.digitPosition
        : null;

    if (relatedTeamNumber !== null && digitPosition !== null) {
      const teamDesc = relatedTeamName
        ? `team ${relatedTeamNumber} (${relatedTeamName})`
        : `team ${relatedTeamNumber}`;
      return `Exchange with ${teamDesc}, digit ${digitPosition}`;
    }
    return "HP exchange";
  }

  if (title && title.trim().length > 0) {
    return title;
  }

  switch (kind) {
    case "manual":
      return "Manual entry";
    case "activity":
    default:
      return "Activity";
  }
}
