/**
 * Canonical team display format used across selects, tables, and headers.
 * Example: "1 · Team Alpha"
 */
export function formatTeamLabel(teamNumber: number, teamName: string): string {
  return `${teamNumber} · ${teamName}`;
}
