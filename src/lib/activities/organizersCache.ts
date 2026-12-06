import { ShortTtlCache } from "@/lib/cache/serverCache";
import { withPgQuery } from "@/lib/db/pg";
import { MovementError } from "@/lib/movements/errors";
import {
  validateFreeOrganizerName,
  type OrganizerKind,
} from "./organizerValidation";

const ORGANIZERS_TTL_MS = 60_000;
const organizersListCache = new ShortTtlCache<string[]>(
  "organizers",
  ORGANIZERS_TTL_MS,
);
const CACHE_KEY = "all";

/**
 * Reads explicit `x-organizer-kind` request header inside Next.js server scope;
 * safely returns `undefined` outside an active HTTP request (e.g. unit tests).
 */
export async function readRequestOrganizerKind(): Promise<
  OrganizerKind | undefined
> {
  try {
    const mod = await import("next/headers");
    const hdrs = await mod.headers();
    const raw = hdrs.get("x-organizer-kind")?.trim().toLowerCase();
    if (raw === "other") return "other";
    if (raw === "listed") return "listed";
  } catch {
    // Not in a Next.js request context
  }
  return undefined;
}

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

export interface VerifyOrganizerOptions {
  organizerKind?: OrganizerKind;
  loader?: () => Promise<string[]>;
}

/**
 * Verifies an organizer name:
 * - When explicit `organizerKind === "other"` (from option or `x-organizer-kind`),
 *   validates as a trimmed free-text name without reading or writing `organizers`
 *   or touching the cache.
 * - Otherwise verifies against the cached `organizers` list (refreshing once on miss).
 */
export async function verifyOrganizerCached(
  organizerName: string,
  loaderOrOptions?: (() => Promise<string[]>) | VerifyOrganizerOptions,
): Promise<string> {
  const options: VerifyOrganizerOptions =
    typeof loaderOrOptions === "function"
      ? { loader: loaderOrOptions }
      : (loaderOrOptions ?? {});
  const loader = options.loader ?? getCachedOrganizers;
  const effectiveKind =
    options.organizerKind ?? (await readRequestOrganizerKind());

  if (effectiveKind === "other") {
    const check = validateFreeOrganizerName(organizerName);
    if (!check.ok) {
      throw new MovementError("INVALID_ORGANIZER", 400, check.error);
    }
    return check.normalized;
  }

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

