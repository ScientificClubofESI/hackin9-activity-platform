import "server-only";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { MovementError } from "@/lib/movements/errors";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { seedOrganizersCache } from "./organizersCache";
import {
  normalizeFreeText,
  validateFreeOrganizerName,
} from "./organizerValidation";

export interface SavedOrganizerResult {
  organizer: string;
  created: boolean;
  organizers: string[];
}

function sortOrganizerNames(names: Iterable<string>): string[] {
  return Array.from(
    new Set(Array.from(names, (n) => n.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));
}

function findMatchingOrganizerName(
  rows: Array<{ name: string }>,
  normalizedTarget: string,
): string | null {
  const targetLower = normalizedTarget.toLocaleLowerCase("en-US");
  for (const row of rows) {
    const existingNormalized = normalizeFreeText(row.name).toLocaleLowerCase("en-US");
    if (existingNormalized === targetLower) {
      return row.name;
    }
  }
  return null;
}

/**
 * Fetches the current sorted shared organizer list from Postgres and refreshes
 * the server memory cache.
 */
export async function listSharedOrganizers(): Promise<string[]> {
  const res = await withPgQuery((db) =>
    db.query<{ name: string }>(`SELECT name FROM organizers ORDER BY name ASC`),
  );
  const organizers = sortOrganizerNames(res.rows.map((r) => r.name));
  seedOrganizersCache(organizers);
  return organizers;
}

/**
 * Persists a new organizer name to the shared `organizers` table using an
 * atomic Postgres transaction and advisory lock so concurrent submissions and
 * case/whitespace duplicates resolve cleanly to a single canonical row.
 */
export async function addSharedOrganizer(
  rawName: string,
): Promise<SavedOrganizerResult> {
  const check = validateFreeOrganizerName(rawName);
  if (!check.ok) {
    throw new MovementError("INVALID_ORGANIZER", 400, check.error);
  }
  const normalized = check.normalized;
  const lockKey = `organizer:${normalized.toLocaleLowerCase("en-US")}`;

  const result = await withPgTransaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lockKey]);

    const existingRes = await tx.query<{ name: string }>(
      `SELECT name FROM organizers ORDER BY id ASC`,
    );
    const existingMatch = findMatchingOrganizerName(
      existingRes.rows,
      normalized,
    );

    if (existingMatch) {
      return {
        organizer: existingMatch,
        created: false,
        organizers: sortOrganizerNames(existingRes.rows.map((r) => r.name)),
      };
    }

    const insertRes = await tx.query<{ name: string }>(
      `INSERT INTO organizers (name)
       VALUES ($1)
       ON CONFLICT (name) DO NOTHING
       RETURNING name`,
      [normalized],
    );

    if (insertRes.rows[0]?.name) {
      const savedName = insertRes.rows[0].name;
      const allNames = sortOrganizerNames([
        ...existingRes.rows.map((r) => r.name),
        savedName,
      ]);
      return {
        organizer: savedName,
        created: true,
        organizers: allNames,
      };
    }

    // Fallback re-read if another concurrent writer committed right before lock/conflict
    const reloadRes = await tx.query<{ name: string }>(
      `SELECT name FROM organizers ORDER BY id ASC`,
    );
    const canonical =
      findMatchingOrganizerName(reloadRes.rows, normalized) ?? normalized;
    return {
      organizer: canonical,
      created: false,
      organizers: sortOrganizerNames(reloadRes.rows.map((r) => r.name)),
    };
  });

  seedOrganizersCache(result.organizers);

  if (result.created) {
    try {
      await broadcastRealtimeEvent("organizers_updated", {
        organizer: result.organizer,
      });
    } catch {
      // Realtime notification failure never fails a committed organizer save
    }
  }

  return result;
}
