export interface StandingRow {
  teamNumber: number;
  name: string;
  total: number;
  rank: number;
  activeMovements: number;
}

/**
 * Sorts standings from team_totals by rank ascending (ties share the same rank),
 * and within ties by team number ascending.
 */
export function sortGlobalStandings(rows: StandingRow[]): StandingRow[] {
  return [...rows].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (b.total !== a.total) return b.total - a.total;
    return a.teamNumber - b.teamNumber;
  });
}
