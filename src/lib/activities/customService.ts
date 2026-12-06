import "server-only";
import crypto from "node:crypto";
import { verifyOrganizerCached } from "@/lib/activities/organizersCache";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { withPgTransaction } from "@/lib/db/pg";
import { MovementError, mapPgError } from "@/lib/movements";
import type { TxClient } from "@/lib/movements/cancellations";
import type { RuleType } from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { toSafeInt } from "@/lib/validation/ids";
import {
  buildCustomActivityDefinition,
  CUSTOM_ACTIVITY_ID_PREFIX,
  isActivityHidden,
  isCustomActivityRecord,
  normalizeActivityNameCompareKey,
  validateActionLabel,
  validateActivityName,
  type CustomActivitySpec,
} from "./customValidation";

const CUSTOM_ACTIVITY_ADVISORY_LOCK_KEY = 7249101;

export interface ActivityDbRecord {
  id: string;
  name: string;
  sort_order: number;
  rule_type: RuleType;
  input_mode: string;
  params: Record<string, unknown>;
  min_points: number;
  max_points: number;
  status: "open";
  finished_at: null;
}

export function generateCustomActivityId(): string {
  return `${CUSTOM_ACTIVITY_ID_PREFIX}${crypto.randomBytes(6).toString("hex")}`;
}

function normalizeActivityDbRow(row: {
  id: string;
  name: string;
  sort_order: number | string;
  rule_type: RuleType;
  input_mode: string;
  params: unknown;
  min_points: number | string;
  max_points: number | string;
}): ActivityDbRecord {
  return {
    id: row.id,
    name: row.name,
    sort_order: toSafeInt(row.sort_order),
    rule_type: row.rule_type,
    input_mode: row.input_mode,
    params:
      row.params && typeof row.params === "object" && !Array.isArray(row.params)
        ? (row.params as Record<string, unknown>)
        : {},
    min_points: toSafeInt(row.min_points),
    max_points: toSafeInt(row.max_points),
    status: "open",
    finished_at: null,
  };
}

export async function createCustomActivityInTx(
  tx: TxClient,
  input: {
    name: string;
    spec: CustomActivitySpec;
    organizerName: string;
    idGenerator?: () => string;
  },
): Promise<ActivityDbRecord> {
  const nameCheck = validateActivityName(input.name);
  if (!nameCheck.ok) {
    throw new MovementError("VALIDATION", 400, nameCheck.error);
  }
  if (input.spec.kind === "ranking") {
    const labelCheck = validateActionLabel(input.spec.actionLabel);
    if (!labelCheck.ok) {
      throw new MovementError("VALIDATION", 400, labelCheck.error);
    }
  }

  // Serialize concurrent custom activity creates/renames on Postgres.
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [
    CUSTOM_ACTIVITY_ADVISORY_LOCK_KEY,
  ]);

  const existingRes = await tx.query<{
    id: string;
    name: string;
    sort_order: number | string;
  }>(
    `SELECT id, name, sort_order
     FROM activities
     ORDER BY sort_order ASC
     FOR UPDATE`,
  );

  const incomingKey = normalizeActivityNameCompareKey(nameCheck.normalized);
  const existingIds = new Set<string>();
  let maxSortOrder = 0;

  for (const row of existingRes.rows) {
    existingIds.add(row.id);
    const sortOrder = toSafeInt(row.sort_order);
    if (sortOrder > maxSortOrder) {
      maxSortOrder = sortOrder;
    }
    if (normalizeActivityNameCompareKey(row.name) === incomingKey) {
      throw new MovementError(
        "VALIDATION",
        409,
        "An activity with this name already exists.",
      );
    }
  }

  const nextId = input.idGenerator ?? generateCustomActivityId;
  let id = nextId();
  let attempts = 0;
  while (existingIds.has(id) && attempts < 10) {
    id = nextId();
    attempts++;
  }
  if (!id.startsWith(CUSTOM_ACTIVITY_ID_PREFIX) || existingIds.has(id)) {
    throw new MovementError(
      "VALIDATION",
      409,
      "Failed to allocate a unique activity identifier.",
    );
  }

  const def = buildCustomActivityDefinition({
    spec: input.spec,
    organizer: input.organizerName,
  });

  const inserted = await tx.query<{
    id: string;
    name: string;
    sort_order: number | string;
    rule_type: RuleType;
    input_mode: string;
    params: unknown;
    min_points: number | string;
    max_points: number | string;
  }>(
    `INSERT INTO activities (
       id, name, sort_order, rule_type, input_mode, params, min_points, max_points
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
     RETURNING id, name, sort_order, rule_type, input_mode, params, min_points, max_points`,
    [
      id,
      nameCheck.normalized,
      maxSortOrder + 1,
      def.ruleType,
      def.inputMode,
      JSON.stringify(def.params),
      def.bounds.min_points,
      def.bounds.max_points,
    ],
  );

  return normalizeActivityDbRow(inserted.rows[0]);
}

export async function updateCustomActivityInTx(
  tx: TxClient,
  activityId: string,
  input: {
    name?: string;
    spec?: CustomActivitySpec;
    hidden?: boolean;
    organizerName: string;
  },
): Promise<ActivityDbRecord> {
  await tx.query(`SELECT pg_advisory_xact_lock($1)`, [
    CUSTOM_ACTIVITY_ADVISORY_LOCK_KEY,
  ]);

  const allRes = await tx.query<{
    id: string;
    name: string;
    sort_order: number | string;
    rule_type: RuleType;
    input_mode: string;
    params: unknown;
    min_points: number | string;
    max_points: number | string;
  }>(
    `SELECT id, name, sort_order, rule_type, input_mode, params, min_points, max_points
     FROM activities
     ORDER BY sort_order ASC
     FOR UPDATE`,
  );

  const target = allRes.rows.find((r) => r.id === activityId);
  if (!target) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (!isCustomActivityRecord(target.id, target.params)) {
    throw new MovementError(
      "VALIDATION",
      403,
      "Only custom activities can be edited.",
    );
  }

  let nextName = target.name;
  if (input.name !== undefined) {
    const nameCheck = validateActivityName(input.name);
    if (!nameCheck.ok) {
      throw new MovementError("VALIDATION", 400, nameCheck.error);
    }
    const nextKey = normalizeActivityNameCompareKey(nameCheck.normalized);
    for (const row of allRes.rows) {
      if (row.id === target.id) continue;
      if (normalizeActivityNameCompareKey(row.name) === nextKey) {
        throw new MovementError(
          "VALIDATION",
          409,
          "An activity with this name already exists.",
        );
      }
    }
    nextName = nameCheck.normalized;
  }

  const prevParams =
    target.params &&
    typeof target.params === "object" &&
    !Array.isArray(target.params)
      ? (target.params as Record<string, unknown>)
      : {};
  const nextHidden =
    input.hidden !== undefined ? input.hidden : isActivityHidden(prevParams);
  const createdBy =
    typeof prevParams.created_by === "string"
      ? prevParams.created_by
      : input.organizerName;
  const createdAt =
    typeof prevParams.created_at === "string"
      ? prevParams.created_at
      : new Date().toISOString();

  let nextParams: Record<string, unknown> = {
    ...prevParams,
    custom: true,
    created_by: createdBy,
    created_at: createdAt,
    hidden: nextHidden,
  };
  let nextMinPoints = toSafeInt(target.min_points);
  let nextMaxPoints = toSafeInt(target.max_points);

  if (input.spec !== undefined) {
    const expectedKind =
      target.rule_type === "ranking"
        ? "ranking"
        : target.rule_type === "capped_counter"
          ? "simple"
          : null;
    if (!expectedKind || input.spec.kind !== expectedKind) {
      throw new MovementError(
        "VALIDATION",
        400,
        "Activity type cannot be changed after creation.",
      );
    }
    if (input.spec.kind === "ranking") {
      const labelCheck = validateActionLabel(input.spec.actionLabel);
      if (!labelCheck.ok) {
        throw new MovementError("VALIDATION", 400, labelCheck.error);
      }
    }
    const rebuilt = buildCustomActivityDefinition({
      spec: input.spec,
      organizer: createdBy,
      createdAt,
      hidden: nextHidden,
    });
    nextParams = rebuilt.params as unknown as Record<string, unknown>;
    nextMinPoints = rebuilt.bounds.min_points;
    nextMaxPoints = rebuilt.bounds.max_points;
  }

  const updated = await tx.query<{
    id: string;
    name: string;
    sort_order: number | string;
    rule_type: RuleType;
    input_mode: string;
    params: unknown;
    min_points: number | string;
    max_points: number | string;
  }>(
    `UPDATE activities
     SET name = $2,
         params = $3::jsonb,
         min_points = $4,
         max_points = $5
     WHERE id = $1
     RETURNING id, name, sort_order, rule_type, input_mode, params, min_points, max_points`,
    [
      target.id,
      nextName,
      JSON.stringify(nextParams),
      nextMinPoints,
      nextMaxPoints,
    ],
  );

  return normalizeActivityDbRow(updated.rows[0]);
}

export async function deleteCustomActivityInTx(
  tx: TxClient,
  activityId: string,
): Promise<{ deletedId: string }> {
  const actRes = await tx.query<{ id: string; params: unknown }>(
    `SELECT id, params
     FROM activities
     WHERE id = $1
     FOR UPDATE`,
    [activityId],
  );
  const target = actRes.rows[0];
  if (!target) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (!isCustomActivityRecord(target.id, target.params)) {
    throw new MovementError(
      "VALIDATION",
      403,
      "Only custom activities can be deleted.",
    );
  }

  const refsRes = await tx.query<{
    has_mov: boolean;
    has_state: boolean;
    has_checkin: boolean;
  }>(
    `SELECT
       EXISTS (SELECT 1 FROM point_movements WHERE activity_id = $1) AS has_mov,
       EXISTS (SELECT 1 FROM activity_team_state WHERE activity_id = $1) AS has_state,
       EXISTS (SELECT 1 FROM checkin_validations WHERE activity_id = $1) AS has_checkin`,
    [activityId],
  );
  const refs = refsRes.rows[0];
  if (refs?.has_mov || refs?.has_state || refs?.has_checkin) {
    throw new MovementError(
      "VALIDATION",
      409,
      "This activity already has recorded points. Hide it instead.",
    );
  }

  await tx.query(`DELETE FROM activities WHERE id = $1`, [activityId]);
  return { deletedId: activityId };
}

export async function createCustomActivity(input: {
  name: string;
  spec: CustomActivitySpec;
  organizer: string;
}): Promise<ActivityDbRecord> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(input.organizer);
    const created = await withPgTransaction((tx) =>
      createCustomActivityInTx(tx, {
        name: input.name,
        spec: input.spec,
        organizerName: verifiedOrganizer,
      }),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId: created.id,
    });
    return created;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function updateCustomActivity(
  activityId: string,
  input: {
    name?: string;
    spec?: CustomActivitySpec;
    hidden?: boolean;
    organizer: string;
  },
): Promise<ActivityDbRecord> {
  try {
    const verifiedOrganizer = await verifyOrganizerCached(input.organizer);
    const updated = await withPgTransaction((tx) =>
      updateCustomActivityInTx(tx, activityId, {
        name: input.name,
        spec: input.spec,
        hidden: input.hidden,
        organizerName: verifiedOrganizer,
      }),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId: updated.id,
    });
    return updated;
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function deleteCustomActivity(
  activityId: string,
  organizer: string,
): Promise<{ deletedId: string }> {
  try {
    await verifyOrganizerCached(organizer);
    const result = await withPgTransaction((tx) =>
      deleteCustomActivityInTx(tx, activityId),
    );

    invalidateScoreCaches();
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId,
    });
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}
