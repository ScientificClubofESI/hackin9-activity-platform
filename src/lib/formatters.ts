/**
 * Canonical team display format used across selects, tables, and headers.
 * Example: "1 · Team Alpha"
 */
export function formatTeamLabel(teamNumber: number, teamName: string): string {
  return `${teamNumber} · ${teamName}`;
}

/**
 * Capitalizes each word in a config role label (e.g. "technical team" -> "Technical Team"),
 * falling back to the provided localized label when blank.
 */
export function formatRoleLabel(
  label: string | null | undefined,
  fallback: string,
): string {
  const trimmed = label?.trim();
  if (!trimmed) return fallback;
  return trimmed.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const algiersTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Algiers",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * Formats an ISO timestamp in the Africa/Algiers timezone (UTC+1) as HH:MM:SS.
 */
export function formatAlgiersTime(
  isoTimestamp: string | null | undefined,
  emptyLabel = "—",
): string {
  if (!isoTimestamp) return emptyLabel;
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return emptyLabel;
  return algiersTimeFormatter.format(parsed);
}
