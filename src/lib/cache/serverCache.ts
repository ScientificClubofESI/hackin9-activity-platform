interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const globalForCache = globalThis as unknown as {
  __hackpointsCaches?: Map<string, Map<string, CacheEntry<unknown>>>;
};

function getRegistry(): Map<string, Map<string, CacheEntry<unknown>>> {
  if (!globalForCache.__hackpointsCaches) {
    globalForCache.__hackpointsCaches = new Map();
  }
  return globalForCache.__hackpointsCaches;
}

export class ShortTtlCache<T> {
  private readonly namespace: string;
  private readonly defaultTtlMs: number;

  constructor(namespace: string, defaultTtlMs: number) {
    this.namespace = namespace;
    this.defaultTtlMs = defaultTtlMs;
  }

  private store(): Map<string, CacheEntry<unknown>> {
    const reg = getRegistry();
    let map = reg.get(this.namespace);
    if (!map) {
      map = new Map();
      reg.set(this.namespace, map);
    }
    return map;
  }

  get(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.store().get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= nowMs) {
      this.store().delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs, nowMs = Date.now()): void {
    this.store().set(key, {
      value,
      expiresAt: nowMs + ttlMs,
    });
  }

  delete(key: string): void {
    this.store().delete(key);
  }

  clear(): void {
    this.store().clear();
  }
}

export const rankingReadCache = new ShortTtlCache<unknown>("ranking", 1_500);
export const teamHistoryReadCache = new ShortTtlCache<unknown>("teamHistory", 1_500);
export const teamLedgerReadCache = new ShortTtlCache<unknown>("teamLedger", 1_500);
export const accessOptionsReadCache = new ShortTtlCache<unknown>("accessOptions", 1_500);

/**
 * Invalidates short-lived server caches for standings, team history, and ledger.
 * Safe to invoke after any committed point movement, purchase, transfer, or activity finish.
 */
export function invalidateScoreCaches(teamNumbers?: number[]): void {
  rankingReadCache.clear();
  if (!teamNumbers || teamNumbers.length === 0) {
    teamHistoryReadCache.clear();
    teamLedgerReadCache.clear();
    return;
  }
  for (const num of teamNumbers) {
    teamLedgerReadCache.delete(String(num));
    teamHistoryReadCache.delete(`${num}:0:0`);
    teamHistoryReadCache.delete(`${num}:1:0`);
    teamHistoryReadCache.delete(`${num}:0:1`);
    teamHistoryReadCache.delete(`${num}:1:1`);
  }
}

/**
 * Invalidates all short-lived server caches that expose team names or standings.
 * Safe to call after team naming, tech rename/reset, or config import.
 */
export function invalidateAllTeamCaches(): void {
  rankingReadCache.clear();
  teamHistoryReadCache.clear();
  teamLedgerReadCache.clear();
  accessOptionsReadCache.clear();
}

