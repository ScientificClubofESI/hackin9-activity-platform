import "server-only";
import { z } from "zod";
import { requireOrganizerInTx } from "@/lib/activities/requireOrganizer";
import {
  validateManualOtherLabel,
  type OrganizerKind,
} from "@/lib/activities/organizerValidation";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { withPgTransaction } from "@/lib/db/pg";
import type { RuleType } from "@/lib/rules/types";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { positiveBigintIdSchema, toSafeInt } from "@/lib/validation/ids";
import {
  cancelMovementInTx,
  correctMovementInTx,
  type CancelResult,
  type CorrectResult,
} from "./cancellations";
import { type EarnedCeilingDecision } from "./ceiling";
import { getConfiguredEarnedCeiling } from "./ceilingConfig";
import { syncTeamActivityMovementInTx } from "./liveSync";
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

const organizerKindSchema = z.enum(["listed", "other"]).optional();

const createActivityMovementsSchema = z.object({
  activityId: z.string().trim().min(1),
  organizer: z.string().trim().min(1, "Organizer is required."),
  organizerKind: organizerKindSchema,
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
  organizerKind: organizerKindSchema,
});

const cancelSchema = z.object({
  movementId: positiveBigintIdSchema("movementId"),
  organizer: z.string().trim().min(1, "Organizer is required."),
  organizerKind: organizerKindSchema,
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
  organizerKind: organizerKindSchema,
});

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
      const organizerName = await requireOrganizerInTx(
        client,
        parsed.data.organizer,
        { organizerKind: parsed.data.organizerKind },
      );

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
      if (activity.rule_type === "capped_counter") {
        throw new MovementError(
          "VALIDATION",
          400,
          "Live capped counter activities update movements via counter-state.",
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

        const synced = await syncTeamActivityMovementInTx(client, {
          activityId: activity.id,
          teamNumber: entry.teamNumber,
          computedPoints: entry.points,
          result: entry.result,
          ruleSnapshot: snapshot,
          organizerName,
          ceilingOverride:
            options?.ceilingOverride !== undefined
              ? options.ceilingOverride
              : getConfiguredEarnedCeiling(),
          activeMovement: null,
        });
        const decision: EarnedCeilingDecision = synced.decision;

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
          movementId: synced.movementId,
        });
      }

      return results;
    });

    invalidateScoreCaches(entries.map((e) => e.teamNumber));
    await broadcastRealtimeEvent("ranking_updated", {
      activityId: parsed.data.activityId,
    });

    return { activityId: parsed.data.activityId, recorded };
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
  organizerKind?: OrganizerKind;
}): Promise<{ movementId: number; teamNumber: number; points: number }> {
  const parsed = manualMovementSchema.safeParse(input);
  if (!parsed.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      parsed.error.issues.map((i) => i.message).join("; "),
    );
  }

  const { teamNumber, activityId, label, points, organizer, organizerKind } =
    parsed.data;
  const trimmedLabel = label?.trim() || null;

  let resolvedManualLabel = trimmedLabel;
  if (!activityId) {
    const labelCheck = validateManualOtherLabel(trimmedLabel ?? "");
    if (!labelCheck.ok) {
      throw new MovementError("VALIDATION", 400, labelCheck.error);
    }
    resolvedManualLabel = labelCheck.normalized;
  }

  try {
    const movementId = await withPgTransaction(async (client) => {
      const organizerName = await requireOrganizerInTx(client, organizer, {
        organizerKind,
      });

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

      let resolvedLabel = resolvedManualLabel;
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
    await broadcastRealtimeEvent("ranking_updated", { teamNumber });

    return { movementId, teamNumber, points };
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function cancelMovement(input: {
  movementId: number;
  organizer: string;
  organizerKind?: OrganizerKind;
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
      const organizerName = await requireOrganizerInTx(
        client,
        parsed.data.organizer,
        { organizerKind: parsed.data.organizerKind },
      );
      return cancelMovementInTx(client, {
        movementId: parsed.data.movementId,
        organizerName,
      });
    });

    invalidateScoreCaches(result.affectedTeams);
    await broadcastRealtimeEvent("ranking_updated", {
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
  organizerKind?: OrganizerKind;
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
      const organizerName = await requireOrganizerInTx(
        client,
        parsed.data.organizer,
        { organizerKind: parsed.data.organizerKind },
      );
      return correctMovementInTx(client, {
        movementId: parsed.data.movementId,
        newPoints: parsed.data.points,
        newLabel: parsed.data.label,
        newResult: parsed.data.result,
        organizerName,
      });
    });

    invalidateScoreCaches([result.teamNumber]);
    await broadcastRealtimeEvent("ranking_updated", {
      teamNumber: result.teamNumber,
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}
