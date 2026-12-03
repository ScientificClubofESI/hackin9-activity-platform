export interface ChainableMovement {
  id: number;
  replaces_id?: number | null;
  status: "active" | "cancelled";
}

export interface MovementChain<T extends ChainableMovement> {
  head: T;
  olderRevisions: T[];
}

/**
 * Groups movements connected via `replaces_id` into single revision chains.
 * Each chain exposes its latest entry as `head` and any older superseded
 * revisions in newest-to-oldest order under `olderRevisions`.
 */
export function groupMovementChains<T extends ChainableMovement>(
  rows: readonly T[],
): Array<MovementChain<T>> {
  if (rows.length === 0) return [];

  const byId = new Map<number, T>();
  const replacedIds = new Set<number>();

  for (const row of rows) {
    byId.set(row.id, row);
    if (typeof row.replaces_id === "number" && row.replaces_id > 0) {
      replacedIds.add(row.replaces_id);
    }
  }

  const visited = new Set<number>();
  const chains: Array<MovementChain<T>> = [];

  for (const row of rows) {
    if (replacedIds.has(row.id) || visited.has(row.id)) {
      continue;
    }

    visited.add(row.id);
    const olderRevisions: T[] = [];
    let prevId = row.replaces_id ?? null;

    while (typeof prevId === "number" && prevId > 0 && !visited.has(prevId)) {
      const prevRow = byId.get(prevId);
      if (!prevRow) break;
      visited.add(prevRow.id);
      olderRevisions.push(prevRow);
      prevId = prevRow.replaces_id ?? null;
    }

    chains.push({ head: row, olderRevisions });
  }

  // Defensive fallback for any orphan cyclic rows
  for (const row of rows) {
    if (!visited.has(row.id)) {
      visited.add(row.id);
      chains.push({ head: row, olderRevisions: [] });
    }
  }

  return chains;
}
