export const DEFAULT_TEAM_NAME_TEMPLATE = "Team {number}";

/**
 * Resolves the placeholder name for an unnamed team from a template
 * containing `{number}` (e.g. `"Team {number}"` -> `"Team 1"`).
 */
export function formatDefaultTeamName(
  teamNumber: number,
  template: string = DEFAULT_TEAM_NAME_TEMPLATE,
): string {
  const effectiveTemplate = template.trim() || DEFAULT_TEAM_NAME_TEMPLATE;
  return effectiveTemplate.replace(/\{number\}/g, String(teamNumber)).trim();
}

/**
 * Returns `true` when `team.name` equals the configured default placeholder
 * for `team.number` (after trimming).
 */
export function isDefaultTeamName(
  team: { number: number; name: string },
  template: string = DEFAULT_TEAM_NAME_TEMPLATE,
): boolean {
  const normalized = team.name.trim();
  const defaultName = formatDefaultTeamName(team.number, template);
  return normalized === defaultName;
}

/**
 * Canonical team display format used across selects, tables, and headers.
 * Unnamed teams (`Team 1`) display as `"Team 1"`; named teams display as `"1 · Name"`.
 */
export function formatTeamLabel(
  teamNumber: number,
  teamName: string,
  template: string = DEFAULT_TEAM_NAME_TEMPLATE,
): string {
  const trimmed = teamName.trim();
  if (!trimmed || isDefaultTeamName({ number: teamNumber, name: trimmed }, template)) {
    return formatDefaultTeamName(teamNumber, template);
  }
  return `${teamNumber} · ${trimmed}`;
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
