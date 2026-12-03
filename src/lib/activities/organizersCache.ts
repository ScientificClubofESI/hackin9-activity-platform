import { ShortTtlCache } from "@/lib/cache/serverCache";
import { withPgQuery } from "@/lib/db/pg";
import { MovementError } from "@/lib/movements/errors";

const ORGANIZERS_TTL_MS = 60_000;
const organizersListCache = new ShortTtlCache<string[]>(
  "organizers",
  ORGANIZERS_TTL_MS,
);
const CACHE_KEY = "all";

/**
 * Clears the cached organizers list (called when config import runs).
 */
export function invalidateOrganizersCache(): void {
  organizersListCache.clear();
}

export function seedOrganizersCache(names: string[], nowMs = Date.now()): void {
  const normalized = Array.from(
    new Set(names.map((n) => n.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));
  organizersListCache.set(CACHE_KEY, normalized, ORGANIZERS_TTL_MS, nowMs);
}

/**
 * Returns sorted organizer names, backed by a short-TTL globalThis memory cache.
 */
export async function getCachedOrganizers(): Promise<string[]> {
  const cached = organizersListCache.get(CACHE_KEY);
  if (cached) {
    return cached;
  }

  const res = await withPgQuery((db) =>
    db.query<{ name: string }>(
      `SELECT name FROM organizers ORDER BY name ASC`,
    ),
  );
  const names = res.rows.map((r) => r.name);
  seedOrganizersCache(names);
  return names;
}

/**
 * Verifies an organizer name using the cached organizer list first (0 DB queries
 * on hit). On a miss, refreshes once from DB before rejecting with 400.
 */
export async function verifyOrganizerCached(
  organizerName: string,
  loader: () => Promise<string[]> = getCachedOrganizers,
): Promise<string> {
  const trimmed = organizerName.trim();
  if (!trimmed) {
    throw new MovementError(
      "INVALID_ORGANIZER",
      400,
      `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
    );
  }

  const cached = organizersListCache.get(CACHE_KEY);
  if (cached?.includes(trimmed)) {
    return trimmed;
  }

  invalidateOrganizersCache();
  const fresh = await loader();
  seedOrganizersCache(fresh);

  if (fresh.includes(trimmed)) {
    return trimmed;
  }

  throw new MovementError(
    "INVALID_ORGANIZER",
    400,
    `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
  );
}

