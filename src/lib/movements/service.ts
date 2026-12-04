import "server-only";
import { z } from "zod";
import { ShortTtlCache, invalidateScoreCaches } from "@/lib/cache/serverCache";
import { withPgTransaction } from "@/lib/db/pg";
import type { RuleType } from "@/lib/rules/types";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { positiveBigintIdSchema, toSafeInt } from "@/lib/validation/ids";
import {
  cancelMovementInTx,
  correctMovementInTx,
  type CancelResult,
  type CorrectResult,
  type TxClient,
} from "./cancellations";
import {
  applyEarnedCeilingInTx,
  type EarnedCeilingDecision,
} from "./ceiling";
import { getConfiguredEarnedCeiling } from "./ceilingConfig";
import {
  DUPLICATE_ACTIVITY_MESSAGE,
  MovementError,
  mapPgError,
} from "./errors";
import { buildRuleSnapshot } from "./snapshot";

const activityEntrySchema = z.object({
  teamNumber: z.number().int().positive(),
  points: z.number().int(),
  result: z.record(z.string(), z.unknown()).default({}),
});

const createActivityMovementsSchema = z.object({
  activityId: z.string().trim().min(1),
  organizer: z.string().trim().min(1, "Organizer is required."),
  entries: z.array(activityEntrySchema).min(1, "At least one entry is required."),
});

const manualMovementSchema = z.object({
  teamNumber: z.number().int().positive(),
  activityId: z.string().trim().min(1).nullable(),
  label: z.string().trim().max(200).nullable().optional(),
  points: z
    .number()
    .int()
    .refine((n) => n !== 0, "Points must be a non-zero integer."),
  organizer: z.string().trim().min(1, "Organizer is required."),
});

const cancelSchema = z.object({
  movementId: positiveBigintIdSchema("movementId"),
  organizer: z.string().trim().min(1, "Organizer is required."),
});

const correctSchema = z.object({
  movementId: positiveBigintIdSchema("movementId"),
  points: z
    .number()
    .int()
    .refine((n) => n !== 0, "Points must be a non-zero integer."),
  label: z.string().trim().max(200).nullable().optional(),
  result: z.record(z.string(), z.unknown()).optional(),
  organizer: z.string().trim().min(1, "Organizer is required."),
});

const svcOrgCache = new ShortTtlCache<string[]>("organizers", 60_000);

async function requireOrganizer(
  tx: TxClient,
  organizerName: string,
): Promise<string> {
  const trimmed = organizerName.trim();
  const cached = svcOrgCache.get("all");
  if (cached?.includes(trimmed)) {
    return trimmed;
  }

  const allRes = await tx.query<{ name: string }>(
    `SELECT name FROM organizers ORDER BY name ASC`,
  );
  if (allRes.rows.length > 0) {
    const names = allRes.rows.map((r) => r.name);
    svcOrgCache.set("all", names);
    if (names.includes(trimmed)) {
      return trimmed;
    }
    throw new MovementError(
      "INVALID_ORGANIZER",
      400,
      `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
    );
  }

  const singleRes = await tx.query<{ name: string }>(
    `SELECT name FROM organizers WHERE name = $1 LIMIT 1`,
    [trimmed],
  );
  if (!singleRes.rows[0]) {
    throw new MovementError(
      "INVALID_ORGANIZER",
      400,
      `Unknown organizer "${organizerName}". Select a valid organizer in the top bar.`,
    );
  }
  return singleRes.rows[0].name;
}

export interface ActivityMovementEntryResult {
  teamNumber: number;
  points: number;
  computedPoints: number;
  capped: boolean;
  ceilingReached: boolean;
  movementId: number | null;
}

/**
 * Inserts activity point movements for one or more teams in ONE transaction,
 * recording a rule_snapshot of rule_type + params, enforcing the configured
 * team earned-points ceiling via `applyEarnedCeilingInTx`, and broadcasting ranking_updated.
 */
export async function createActivityMovements(
  activityId: string,
  entries: Array<{
    teamNumber: number;
    points: number;
    result: Record<string, unknown>;
  }>,
  organizer: string,
  options?: { ceilingOverride?: number | null },
): Promise<{ activityId: string; recorded: ActivityMovementEntryResult[] }> {
  const parsed = createActivityMovementsSchema.safeParse({
    activityId,
    entries,
    organizer,
  });
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const seenTeams = new Set<number>();
  for (const entry of parsed.data.entries) {
    if (seenTeams.has(entry.teamNumber)) {
      throw new MovementError(
        "VALIDATION",
        400,
        `Duplicate team ${entry.teamNumber} in submission.`,
      );
    }
    seenTeams.add(entry.teamNumber);
  }

  try {
    const recorded = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizer(client, parsed.data.organizer);

      const actRes = await client.query<{
        id: string;
        rule_type: RuleType;
        params: Record<string, unknown>;
        status: "open" | "finished";
      }>(
        `SELECT id, rule_type, params, status
         FROM activities
         WHERE id = $1
         FOR UPDATE`,
        [parsed.data.activityId],
      );

      const activity = actRes.rows[0];
      if (!activity) {
        throw new MovementError("NOT_FOUND", 404, "Activity not found.");
      }
      if (
        activity.status === "finished" &&
        activity.rule_type !== "letters_words_counter"
      ) {
        throw new MovementError(
          "ACTIVITY_FINISHED",
          409,
          "This activity is finished. New entries are blocked; use Corrections to modify existing scores.",
        );
      }
      if (activity.rule_type === "capped_counter") {
        throw new MovementError(
          "VALIDATION",
          400,
          "Live capped counter activities update movements immediately and do not batch-create on finish.",
        );
      }

      const snapshot = buildRuleSnapshot(activity.rule_type, activity.params);
      const results: ActivityMovementEntryResult[] = [];

      for (const entry of parsed.data.entries) {
        const teamRes = await client.query<{ number: number }>(
          `SELECT number FROM teams WHERE number = $1 FOR UPDATE`,
          [entry.teamNumber],
        );
        if (!teamRes.rows[0]) {
          throw new MovementError(
            "NOT_FOUND",
            404,
            `Team ${entry.teamNumber} not found.`,
          );
        }

        const existingActive = await client.query<{ id: number }>(
          `SELECT id FROM point_movements
           WHERE activity_id = $1 AND team_number = $2 AND kind = 'activity' AND status = 'active'
           LIMIT 1`,
          [activity.id, entry.teamNumber],
        );
        if (existingActive.rows.length > 0) {
          throw new MovementError(
            "DUPLICATE_ACTIVITY",
            409,
            DUPLICATE_ACTIVITY_MESSAGE,
          );
        }

        const decision: EarnedCeilingDecision = await applyEarnedCeilingInTx(
          client,
          {
            teamNumber: entry.teamNumber,
            computedPoints: entry.points,
            result: entry.result,
            ceilingOverride:
            options?.ceilingOverride !== undefined
              ? options.ceilingOverride
              : getConfiguredEarnedCeiling(),
          },
        );

        let movementId: number | null = null;
        if (decision.storedPoints !== 0) {
          const inserted = await client.query<{ id: number }>(
            `INSERT INTO point_movements (
               team_number, kind, points, activity_id, result, rule_snapshot, entered_by
             )
             VALUES ($1, 'activity', $2, $3, $4::jsonb, $5::jsonb, $6)
             RETURNING id`,
            [
              entry.teamNumber,
              decision.storedPoints,
              activity.id,
              JSON.stringify(decision.result),
              JSON.stringify(snapshot),
              organizerName,
            ],
          );
          movementId = inserted.rows[0] ? toSafeInt(inserted.rows[0].id) : null;
        }

        const atsData = decision.ceilingCapped
          ? {
              ...decision.result,
              storedPoints: decision.storedPoints,
              ceilingReached: decision.ceilingReached,
            }
          : decision.result;

        await client.query(
          `INSERT INTO activity_team_state (activity_id, team_number, status, data)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (activity_id, team_number) DO UPDATE
             SET status = EXCLUDED.status,
                 data = EXCLUDED.data`,
          [
            activity.id,
            entry.teamNumber,
            entry.points === 0 ? "absent" : "scored",
            JSON.stringify(atsData),
          ],
        );

        results.push({
          teamNumber: entry.teamNumber,
          points: decision.storedPoints,
          computedPoints: decision.computedPoints,
          capped: decision.ceilingCapped,
          ceilingReached: decision.ceilingReached,
          movementId,
        });
      }

      return results;
    });

    invalidateScoreCaches(entries.map((e) => e.teamNumber));
    broadcastRealtimeEvent("ranking_updated", {
      activityId: parsed.data.activityId,
    });

    return { activityId: parsed.data.activityId, recorded };
  } catch (err) {
    throw mapPgError(err);
  }
}

/**
 * Marks an activity as finished, preventing future createActivityMovements calls
 * while still allowing corrections on existing movements.
 */
export async function finishActivity(activityId: string): Promise<{
  id: string;
  status: "finished";
  finished_at: string;
}> {
  if (!activityId.trim()) {
    throw new MovementError("VALIDATION", 400, "Activity id is required.");
  }
  if (activityId.trim() === "find_the_word") {
    throw new MovementError(
      "VALIDATION",
      400,
      "Find the Word stays open for the whole event and cannot be finished.",
    );
  }

  try {
    const result = await withPgTransaction(async (client) => {
      const updated = await client.query<{
        id: string;
        status: "finished";
        finished_at: string;
      }>(
        `UPDATE activities
         SET status = 'finished',
             finished_at = COALESCE(finished_at, now())
         WHERE id = $1
           AND rule_type <> 'letters_words_counter'
         RETURNING id, status, finished_at`,
        [activityId],
      );

      if (!updated.rows[0]) {
        throw new MovementError("NOT_FOUND", 404, "Activity not found.");
      }

      return updated.rows[0];
    });

    invalidateScoreCaches();
    broadcastRealtimeEvent("ranking_updated", { activityId });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

/**
 * Records a manual point movement (linked to an activity or custom "Other" label).
 */
export async function createManualMovement(input: {
  teamNumber: number;
  activityId: string | null;
  label?: string | null;
  points: number;
  organizer: string;
}): Promise<{ movementId: number; teamNumber: number; points: number }> {
  const parsed = manualMovementSchema.safeParse(input);
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const { teamNumber, activityId, label, points, organizer } = parsed.data;
  const trimmedLabel = label?.trim() || null;

  if (!activityId && !trimmedLabel) {
    throw new MovementError(
      "VALIDATION",
      400,
      'A label is required when "Other" is selected.',
    );
  }

  try {
    const movementId = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizer(client, organizer);

      const teamRes = await client.query<{ number: number }>(
        `SELECT number FROM teams WHERE number = $1 LIMIT 1`,
        [teamNumber],
      );
      if (!teamRes.rows[0]) {
        throw new MovementError(
          "NOT_FOUND",
          404,
          `Team ${teamNumber} not found.`,
        );
      }

      let resolvedLabel = trimmedLabel;
      if (activityId) {
        const actRes = await client.query<{ id: string; name: string }>(
          `SELECT id, name FROM activities WHERE id = $1 LIMIT 1`,
          [activityId],
        );
        if (!actRes.rows[0]) {
          throw new MovementError("NOT_FOUND", 404, "Activity not found.");
        }
        resolvedLabel = resolvedLabel ?? `${actRes.rows[0].name} (Manual)`;
      }

      const inserted = await client.query<{ id: number }>(
        `INSERT INTO point_movements (
           team_number, kind, points, activity_id, label, result, entered_by
         )
         VALUES ($1, 'manual', $2, $3, $4, $5::jsonb, $6)
         RETURNING id`,
        [
          teamNumber,
          points,
          activityId,
          resolvedLabel,
          JSON.stringify({ manual: true }),
          organizerName,
        ],
      );

      return toSafeInt(inserted.rows[0].id);
    });

    invalidateScoreCaches([teamNumber]);
    broadcastRealtimeEvent("ranking_updated", { teamNumber });

    return { movementId, teamNumber, points };
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function cancelMovement(input: {
  movementId: number;
  organizer: string;
}): Promise<CancelResult> {
  const parsed = cancelSchema.safeParse(input);
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  try {
    const result = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizer(client, parsed.data.organizer);
      return cancelMovementInTx(client, {
        movementId: parsed.data.movementId,
        organizerName,
      });
    });

    invalidateScoreCaches(result.affectedTeams);
    broadcastRealtimeEvent("ranking_updated", {
      cancelledIds: result.cancelledIds,
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function correctMovement(input: {
  movementId: number;
  points: number;
  label?: string | null;
  result?: Record<string, unknown>;
  organizer: string;
}): Promise<CorrectResult> {
  const parsed = correctSchema.safeParse(input);
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  try {
    const result = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizer(client, parsed.data.organizer);
      return correctMovementInTx(client, {
        movementId: parsed.data.movementId,
        newPoints: parsed.data.points,
        newLabel: parsed.data.label,
        newResult: parsed.data.result,
        organizerName,
      });
    });

    invalidateScoreCaches([result.teamNumber]);
    broadcastRealtimeEvent("ranking_updated", {
      teamNumber: result.teamNumber,
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}
