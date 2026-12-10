import { cappedCounterParamsSchema } from "@/lib/config/schema";
import type { TxClient } from "@/lib/movements/cancellations";
import { syncTeamActivityMovementInTx } from "@/lib/movements/liveSync";
import { MovementError } from "@/lib/movements/errors";
import { buildRuleSnapshot } from "@/lib/movements/snapshot";
import {
  boundsCappedCounter,
  computeCappedCounter,
  computeTargetedCounter,
  isTargetedCappedCounter,
  type CappedCounterParams,
  type RuleType,
} from "@/lib/rules";
import { toSafeInt } from "@/lib/validation/ids";

export interface CounterTargetBreakdown {
  targetTeam: number;
  targetName: string;
  digits: number;
  rawPoints: number;
  points: number;
  capped: boolean;
}

export interface CounterTeamRow {
  teamNumber: number;
  teamName: string;
  targets: Record<number, number>;
  legacyCount: number;
  simpleCount?: number;
  perTarget: CounterTargetBreakdown[];
  totalDigits: number;
  points: number;
  computedPoints: number;
  rawPoints: number;
  activityCapped: boolean;
  ceilingCapped: boolean;
  ceilingReached: boolean;
  totalHp: number;
  earnedActivityHp: number;
}

export interface CounterSnapshot {
  activity: {
    id: string;
    name: string;
    rule_type: RuleType;
    params: CappedCounterParams;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
    finished_at: string | null;
  };
  teams: Array<{ number: number; name: string }>;
  earnedCeiling: number | null;
  rows: CounterTeamRow[];
}

export interface CounterMutationResult {
  updatedRow: CounterTeamRow;
  activityStatus: "open" | "finished";
  earnedCeiling: number | null;
}

interface ActiveCounterMovementRow {
  id: number | string;
  team_number: number | string;
  points: number | string;
  result: unknown;
}

function parsePositiveTargetMap(
  raw: unknown,
  ownTeam: number,
  maxUnits: number,
): Record<number, number> {
  const out: Record<number, number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return out;
  }
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const targetNum = Number(k);
    if (!Number.isInteger(targetNum) || targetNum <= 0 || targetNum === ownTeam) {
      continue;
    }
    if (typeof v !== "number" || !Number.isInteger(v) || v <= 0) {
      continue;
    }
    out[targetNum] = Math.min(maxUnits, v);
  }
  return out;
}

/**
 * Extracts targeted digit counts + optional legacy unassigned digit count
 * from `activity_team_state.data` (primary) and active `point_movements.result` (fallback).
 */
export function extractCounterTargetsAndLegacy(
  params: CappedCounterParams,
  teamNumber: number,
  stateData: unknown,
  activeMovResult: unknown,
): { targets: Record<number, number>; legacyCount: number } {
  const dataObj =
    stateData && typeof stateData === "object"
      ? (stateData as Record<string, unknown>)
      : null;
  const movObj =
    activeMovResult && typeof activeMovResult === "object"
      ? (activeMovResult as Record<string, unknown>)
      : null;

  if (dataObj && "targets" in dataObj) {
    const targets = parsePositiveTargetMap(
      dataObj.targets,
      teamNumber,
      params.max_units,
    );
    const rawLegacy = dataObj.legacyCount;
    const legacyCount =
      typeof rawLegacy === "number" && Number.isInteger(rawLegacy) && rawLegacy > 0
        ? Math.min(params.max_units, rawLegacy)
        : 0;
    return { targets, legacyCount };
  }

  if (movObj && "digitsByTarget" in movObj) {
    const targets = parsePositiveTargetMap(
      movObj.digitsByTarget,
      teamNumber,
      params.max_units,
    );
    const rawUnassigned = movObj.unassignedDigits;
    const legacyCount =
      typeof rawUnassigned === "number" &&
      Number.isInteger(rawUnassigned) &&
      rawUnassigned > 0
        ? Math.min(params.max_units, rawUnassigned)
        : 0;
    return { targets, legacyCount };
  }

  const rawLegacyCount =
    dataObj && typeof dataObj.count === "number"
      ? dataObj.count
      : movObj && typeof movObj.digits === "number"
        ? movObj.digits
        : movObj && typeof movObj.count === "number"
          ? movObj.count
          : 0;
  const legacyCount =
    Number.isInteger(rawLegacyCount) && rawLegacyCount > 0
      ? Math.min(params.max_units, rawLegacyCount)
      : 0;

  return { targets: {}, legacyCount };
}

export function extractSimpleCounterCount(
  maxUnits: number,
  stateData: unknown,
  activeMovResult: unknown,
): number {
  const dataObj =
    stateData && typeof stateData === "object"
      ? (stateData as Record<string, unknown>)
      : null;
  const movObj =
    activeMovResult && typeof activeMovResult === "object"
      ? (activeMovResult as Record<string, unknown>)
      : null;

  const raw =
    dataObj && typeof dataObj.count === "number"
      ? dataObj.count
      : movObj && typeof movObj.count === "number"
        ? movObj.count
        : movObj && typeof movObj.totalDigits === "number"
          ? movObj.totalDigits
          : movObj && typeof movObj.digits === "number"
            ? movObj.digits
            : 0;

  if (!Number.isInteger(raw) || raw <= 0) return 0;
  return Math.min(maxUnits, raw);
}

/**
 * Computes activity-level score (pre-global ceiling) combining targeted entries
 * and any remaining legacy unassigned count under either `per_target` or `per_team` scope.
 */
export function computeCounterScoreWithLegacy(
  params: CappedCounterParams,
  ownTeam: number,
  targets: Record<number, number>,
  legacyCount: number,
): {
  points: number;
  totalDigits: number;
  rawPoints: number;
  activityCapped: boolean;
  perTarget: Array<{
    targetTeam: number;
    digits: number;
    rawPoints: number;
    points: number;
    capped: boolean;
  }>;
} {
  const targeted = computeTargetedCounter(params, targets, ownTeam);
  if (legacyCount <= 0) {
    return {
      points: targeted.points,
      totalDigits: targeted.totalDigits,
      rawPoints: targeted.rawPoints,
      activityCapped: targeted.capped,
      perTarget: targeted.perTarget,
    };
  }

  const scope = params.cap_scope ?? "per_team";
  const legacyRaw = legacyCount * params.points_per_unit;
  const totalDigits = targeted.totalDigits + legacyCount;
  const rawPoints = targeted.rawPoints + legacyRaw;

  if (scope === "per_target") {
    const legacyPoints = Math.min(params.cap_points, legacyRaw);
    const targetedPointsWithoutFloor = targeted.perTarget.reduce(
      (sum, entry) => sum + entry.points,
      0,
    );
    const points = Math.max(
      params.floor_points,
      targetedPointsWithoutFloor + legacyPoints,
    );
    return {
      points,
      totalDigits,
      rawPoints,
      activityCapped: targeted.capped || legacyRaw > params.cap_points,
      perTarget: targeted.perTarget,
    };
  }

  const floored = Math.max(params.floor_points, rawPoints);
  const points = Math.min(params.cap_points, floored);
  return {
    points,
    totalDigits,
    rawPoints,
    activityCapped: rawPoints > params.cap_points,
    perTarget: targeted.perTarget,
  };
}

function buildCounterRow(input: {
  params: CappedCounterParams;
  teamNumber: number;
  teamName: string;
  teamNamesByNumber: Map<number, string>;
  targets: Record<number, number>;
  legacyCount: number;
  simpleCount?: number;
  activeMov: { points: number | string; result: unknown } | null | undefined;
  stateData: unknown;
  totalHp: number;
  earnedActivityHp: number;
  earnedCeiling: number | null;
}): CounterTeamRow {
  const isTargeted = isTargetedCappedCounter(input.params);
  const simpleCount = isTargeted ? 0 : (input.simpleCount ?? 0);
  const scored = isTargeted
    ? computeCounterScoreWithLegacy(
        input.params,
        input.teamNumber,
        input.targets,
        input.legacyCount,
      )
    : (() => {
        const simpleRes = computeCappedCounter(input.params, {
          count: simpleCount,
        });
        const rawPoints = simpleCount * input.params.points_per_unit;
        return {
          points: simpleRes.value,
          totalDigits: simpleCount,
          rawPoints,
          activityCapped: rawPoints > input.params.cap_points,
          perTarget: [],
        };
      })();
  const storedPoints = input.activeMov ? toSafeInt(input.activeMov.points) : 0;
  const movResult =
    input.activeMov?.result && typeof input.activeMov.result === "object"
      ? (input.activeMov.result as Record<string, unknown>)
      : null;
  const dataObj =
    input.stateData && typeof input.stateData === "object"
      ? (input.stateData as Record<string, unknown>)
      : null;

  const computedPoints =
    typeof movResult?.computedPoints === "number"
      ? movResult.computedPoints
      : typeof dataObj?.computedPoints === "number"
        ? dataObj.computedPoints
        : scored.points;

  const hasUnits = isTargeted ? scored.totalDigits > 0 : simpleCount > 0;
  const ceilingCapped =
    Boolean(movResult?.ceilingCapped) ||
    Boolean(dataObj?.ceilingReached) ||
    (input.earnedCeiling !== null &&
      computedPoints > storedPoints &&
      hasUnits);
  const ceilingReached =
    Boolean(dataObj?.ceilingReached) ||
    (input.earnedCeiling !== null &&
      computedPoints > 0 &&
      storedPoints === 0);

  return {
    teamNumber: input.teamNumber,
    teamName: input.teamName,
    targets: input.targets,
    legacyCount: input.legacyCount,
    simpleCount,
    perTarget: scored.perTarget.map((e) => ({
      ...e,
      targetName:
        input.teamNamesByNumber.get(e.targetTeam) ?? `Team ${e.targetTeam}`,
    })),
    totalDigits: scored.totalDigits,
    points: storedPoints,
    computedPoints,
    rawPoints: scored.rawPoints,
    activityCapped: scored.activityCapped,
    ceilingCapped,
    ceilingReached,
    totalHp: input.totalHp,
    earnedActivityHp: input.earnedActivityHp,
  };
}

/**
 * Atomically updates a team's Secret Card digit count for one target team (or decrements
 * a legacy unassigned bucket when `targetTeam === null`) and updates the live movement
 * in ONE transaction with `applyEarnedCeilingInTx` + `replaces_id` chaining.
 */
export async function setTeamTargetDigitsInTx(
  tx: TxClient,
  activityId: string,
  teamNumber: number,
  targetTeam: number | null,
  count: number,
  organizerName: string,
  options?: { ceilingOverride?: number | null },
): Promise<CounterMutationResult> {
  if (!Number.isInteger(count) || count < 0) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Count must be a non-negative integer.",
    );
  }
  if (targetTeam !== null) {
    if (!Number.isInteger(targetTeam) || targetTeam <= 0) {
      throw new MovementError(
        "VALIDATION",
        400,
        "targetTeam must be a positive integer.",
      );
    }
    if (targetTeam === teamNumber) {
      throw new MovementError(
        "VALIDATION",
        400,
        "A team cannot be credited for its own Secret Card digits.",
      );
    }
  }

  // 1. Lock the guessing team row first so concurrent updates & earned ceiling serialize cleanly
  const teamRes = await tx.query<{ number: number | string; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 FOR UPDATE`,
    [teamNumber],
  );
  const team = teamRes.rows[0];
  if (!team) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }
  const canonicalTeamNumber = toSafeInt(team.number);

  const allTeamsRes = await tx.query<{ number: number | string; name: string }>(
    `SELECT number, name FROM teams ORDER BY number ASC`,
  );
  const teamNamesByNumber = new Map<number, string>();
  for (const t of allTeamsRes.rows) {
    teamNamesByNumber.set(toSafeInt(t.number), t.name);
  }
  if (!teamNamesByNumber.has(canonicalTeamNumber)) {
    teamNamesByNumber.set(canonicalTeamNumber, team.name);
  }

  if (targetTeam !== null && !teamNamesByNumber.has(targetTeam)) {
    throw new MovementError(
      "NOT_FOUND",
      404,
      `Target team ${targetTeam} not found.`,
    );
  }

  // 2. Read activity rules & status
  const actRes = await tx.query<{
    id: string;
    rule_type: string;
    params: unknown;
    status: "open" | "finished";
  }>(
    `SELECT id, rule_type, params, status
     FROM activities
     WHERE id = $1
     LIMIT 1`,
    [activityId],
  );
  const activity = actRes.rows[0];
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "capped_counter") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the capped_counter rule.`,
    );
  }

  const parsedParams = cappedCounterParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity capped_counter parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  if (count > params.max_units) {
    throw new MovementError(
      "VALIDATION",
      400,
      `Count must be an integer between 0 and ${params.max_units}.`,
    );
  }

  // 3. Read & lock current ACTIVE movement and current activity_team_state
  const activeRes = await tx.query<ActiveCounterMovementRow>(
    `SELECT id, team_number, points, result
     FROM point_movements
     WHERE activity_id = $1 AND team_number = $2 AND kind = 'activity' AND status = 'active'
     LIMIT 1
     FOR UPDATE`,
    [activityId, canonicalTeamNumber],
  );
  const activeMov = activeRes.rows[0] ?? null;

  const stateRes = await tx.query<{ status: string | null; data: unknown }>(
    `SELECT status, data
     FROM activity_team_state
     WHERE activity_id = $1 AND team_number = $2
     LIMIT 1`,
    [activityId, canonicalTeamNumber],
  );
  const stateData = stateRes.rows[0]?.data ?? null;

  const { targets: currentTargets, legacyCount: currentLegacyCount } =
    extractCounterTargetsAndLegacy(
      params,
      canonicalTeamNumber,
      stateData,
      activeMov?.result,
    );

  const isTargeted = isTargetedCappedCounter(params);

  let nextTargets: Record<number, number> = {};
  let nextLegacyCount = 0;
  let nextSimpleCount = 0;
  let scoredPoints = 0;
  let baseResult: Record<string, unknown>;
  let atsData: Record<string, unknown>;
  let hasRecordedUnits = false;

  if (!isTargeted) {
    if (targetTeam !== null) {
      throw new MovementError(
        "VALIDATION",
        400,
        "This activity does not use target teams.",
      );
    }
    nextSimpleCount = count;
    const simpleRes = computeCappedCounter(params, { count: nextSimpleCount });
    scoredPoints = simpleRes.value;
    const rawPoints = nextSimpleCount * params.points_per_unit;
    const activityCapped = rawPoints > params.cap_points;
    hasRecordedUnits = nextSimpleCount > 0;
    baseResult = {
      count: nextSimpleCount,
      totalDigits: nextSimpleCount,
      unitLabel: params.unit_label,
      targeted: false,
      rawPoints,
      activityCapped,
      computedPoints: scoredPoints,
    };
    atsData = {
      count: nextSimpleCount,
      computedPoints: scoredPoints,
    };
  } else {
    nextTargets = { ...currentTargets };
    nextLegacyCount = currentLegacyCount;

    if (targetTeam === null) {
      if (currentLegacyCount <= 0 || count > currentLegacyCount) {
        throw new MovementError("VALIDATION", 400, "Select a target team.");
      }
      nextLegacyCount = count;
    } else if (count === 0) {
      delete nextTargets[targetTeam];
    } else {
      nextTargets[targetTeam] = count;
    }

    const scored = computeCounterScoreWithLegacy(
      params,
      canonicalTeamNumber,
      nextTargets,
      nextLegacyCount,
    );
    scoredPoints = scored.points;
    hasRecordedUnits = scored.totalDigits > 0;

    const digitsByTarget: Record<string, number> = {};
    for (const entry of scored.perTarget) {
      digitsByTarget[String(entry.targetTeam)] = entry.digits;
    }

    baseResult = {
      digitsByTarget,
      ...(nextLegacyCount > 0 ? { unassignedDigits: nextLegacyCount } : {}),
      totalDigits: scored.totalDigits,
      unitLabel: params.unit_label,
      rawPoints: scored.rawPoints,
      activityCapped: scored.activityCapped,
      computedPoints: scored.points,
    };
    atsData = {
      targets: digitsByTarget,
      ...(nextLegacyCount > 0 ? { legacyCount: nextLegacyCount } : {}),
      computedPoints: scored.points,
    };
  }

  const { decision, storedPoints } = await syncTeamActivityMovementInTx(tx, {
    activityId,
    teamNumber: canonicalTeamNumber,
    computedPoints: scoredPoints,
    result: baseResult,
    ruleSnapshot: buildRuleSnapshot("capped_counter", params),
    organizerName,
    ceilingOverride: options?.ceilingOverride,
    activeMovement: activeMov,
  });

  const atsStatus = hasRecordedUnits ? "scored" : "none";
  if (decision.ceilingCapped) {
    atsData.capped = true;
    atsData.ceilingReached = decision.ceilingReached;
    atsData.earnedCeiling = decision.ceiling;
  }

  await tx.query(
    `INSERT INTO activity_team_state (activity_id, team_number, status, data)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (activity_id, team_number) DO UPDATE
       SET status = EXCLUDED.status,
           data = EXCLUDED.data`,
    [activityId, canonicalTeamNumber, atsStatus, JSON.stringify(atsData)],
  );

  // 5. Read live team_totals + updated active activity earned sum
  const totalRes = await tx.query<{ total: number | string }>(
    `SELECT total FROM team_totals WHERE team_number = $1 LIMIT 1`,
    [canonicalTeamNumber],
  );
  const totalHp =
    totalRes.rows[0] !== undefined
      ? toSafeInt(totalRes.rows[0].total)
      : storedPoints;

  const earnedAfterRes = await tx.query<{ earned: number | string }>(
    `SELECT COALESCE(SUM(points), 0)::integer AS earned
     FROM point_movements
     WHERE team_number = $1
       AND kind = 'activity'
       AND status = 'active'
       AND points > 0`,
    [canonicalTeamNumber],
  );
  const earnedActivityHp =
    earnedAfterRes.rows[0] !== undefined
      ? toSafeInt(earnedAfterRes.rows[0].earned)
      : storedPoints;

  const updatedRow = buildCounterRow({
    params,
    teamNumber: canonicalTeamNumber,
    teamName: team.name,
    teamNamesByNumber,
    targets: nextTargets,
    legacyCount: nextLegacyCount,
    simpleCount: nextSimpleCount,
    activeMov: storedPoints > 0 ? { points: storedPoints, result: decision.result } : null,
    stateData: atsData,
    totalHp,
    earnedActivityHp,
    earnedCeiling: decision.ceiling,
  });

  return {
    updatedRow,
    activityStatus: "open",
    earnedCeiling: decision.ceiling,
  };
}

/**
 * Single-query CTE loader for capped_counter snapshot (1 SQL round trip).
 * Combines `activity_team_state.data` (per-target digits), active `point_movements`,
 * `team_totals`, and per-team earned activity totals.
 */
export async function loadCounterSnapshotFast(
  db: TxClient,
  activityId: string,
  options?: { ceilingOverride?: number | null },
): Promise<CounterSnapshot> {
  const res = await db.query<{
    activity: {
      id: string;
      name: string;
      rule_type: RuleType;
      params: unknown;
      min_points: number;
      max_points: number;
      status: "open" | "finished";
      finished_at: string | null;
    } | null;
    teams: Array<{ number: number; name: string }>;
    movements: Array<{
      id: number | string;
      team_number: number | string;
      points: number | string;
      result: unknown;
    }>;
    states: Array<{
      team_number: number | string;
      status: string | null;
      data: unknown;
    }>;
    totals: Array<{ team_number: number | string; total: number | string }>;
    earned: Array<{ team_number: number | string; earned: number | string }>;
  }>(
    `WITH act AS (
       SELECT id, name, rule_type, params, min_points, max_points, status, finished_at
       FROM activities
       WHERE id = $1
       LIMIT 1
     ),
     teams_agg AS (
       SELECT COALESCE(json_agg(t ORDER BY t.number ASC), '[]'::json) AS rows
       FROM (SELECT number, name FROM teams ORDER BY number ASC) t
     ),
     mov_agg AS (
       SELECT COALESCE(json_agg(pm), '[]'::json) AS rows
       FROM (
         SELECT id, team_number, points, result
         FROM point_movements
         WHERE activity_id = $1 AND kind = 'activity' AND status = 'active'
       ) pm
     ),
     ats_agg AS (
       SELECT COALESCE(json_agg(ats), '[]'::json) AS rows
       FROM (
         SELECT team_number, status, data
         FROM activity_team_state
         WHERE activity_id = $1
       ) ats
     ),
     tot_agg AS (
       SELECT COALESCE(json_agg(tt), '[]'::json) AS rows
       FROM (
         SELECT team_number, total
         FROM team_totals
       ) tt
     ),
     earned_agg AS (
       SELECT COALESCE(json_agg(ea), '[]'::json) AS rows
       FROM (
         SELECT team_number, COALESCE(SUM(points), 0)::integer AS earned
         FROM point_movements
         WHERE kind = 'activity' AND status = 'active' AND points > 0
         GROUP BY team_number
       ) ea
     )
     SELECT
       (SELECT row_to_json(act) FROM act) AS activity,
       (SELECT rows FROM teams_agg) AS teams,
       (SELECT rows FROM mov_agg) AS movements,
       (SELECT rows FROM ats_agg) AS states,
       (SELECT rows FROM tot_agg) AS totals,
       (SELECT rows FROM earned_agg) AS earned`,
    [activityId],
  );

  const raw = res.rows[0];
  const activity = raw?.activity ?? null;
  if (!activity) {
    throw new MovementError("NOT_FOUND", 404, "Activity not found.");
  }
  if (activity.rule_type !== "capped_counter") {
    throw new MovementError(
      "VALIDATION",
      400,
      `Activity "${activity.id}" does not use the capped_counter rule.`,
    );
  }
  const parsedParams = cappedCounterParamsSchema.safeParse(activity.params);
  if (!parsedParams.success) {
    throw new MovementError(
      "VALIDATION",
      400,
      "Activity capped_counter parameters are invalid.",
    );
  }
  const params = parsedParams.data;

  const teams = (raw?.teams ?? []).map((t) => ({
    number: toSafeInt(t.number),
    name: t.name,
  }));
  const teamNamesByNumber = new Map(teams.map((t) => [t.number, t.name]));

  const movByTeam = new Map<
    number,
    { points: number | string; result: unknown }
  >();
  for (const m of raw?.movements ?? []) {
    movByTeam.set(toSafeInt(m.team_number), m);
  }

  const stateByTeam = new Map<number, unknown>();
  for (const s of raw?.states ?? []) {
    stateByTeam.set(toSafeInt(s.team_number), s.data);
  }

  const totalByTeam = new Map<number, number>();
  for (const t of raw?.totals ?? []) {
    totalByTeam.set(toSafeInt(t.team_number), toSafeInt(t.total));
  }

  const earnedByTeam = new Map<number, number>();
  for (const e of raw?.earned ?? []) {
    earnedByTeam.set(toSafeInt(e.team_number), toSafeInt(e.earned));
  }

  const earnedCeiling = options?.ceilingOverride ?? null;

  const isTargeted = isTargetedCappedCounter(params);
  const rows: CounterTeamRow[] = teams.map((team) => {
    const activeMov = movByTeam.get(team.number);
    const stateData = stateByTeam.get(team.number) ?? null;
    if (!isTargeted) {
      const simpleCount = extractSimpleCounterCount(
        params.max_units,
        stateData,
        activeMov?.result,
      );
      return buildCounterRow({
        params,
        teamNumber: team.number,
        teamName: team.name,
        teamNamesByNumber,
        targets: {},
        legacyCount: 0,
        simpleCount,
        activeMov,
        stateData,
        totalHp: totalByTeam.get(team.number) ?? 0,
        earnedActivityHp: earnedByTeam.get(team.number) ?? 0,
        earnedCeiling,
      });
    }
    const { targets, legacyCount } = extractCounterTargetsAndLegacy(
      params,
      team.number,
      stateData,
      activeMov?.result,
    );
    return buildCounterRow({
      params,
      teamNumber: team.number,
      teamName: team.name,
      teamNamesByNumber,
      targets,
      legacyCount,
      activeMov,
      stateData,
      totalHp: totalByTeam.get(team.number) ?? 0,
      earnedActivityHp: earnedByTeam.get(team.number) ?? 0,
      earnedCeiling,
    });
  });

  const effectiveBounds =
    isTargeted && params.cap_scope === "per_target" && teams.length > 0
      ? boundsCappedCounter(params, { teamCount: teams.length })
      : {
          min_points: toSafeInt(activity.min_points),
          max_points: toSafeInt(activity.max_points),
        };

  return {
    activity: {
      id: activity.id,
      name: activity.name,
      rule_type: activity.rule_type,
      params,
      min_points: effectiveBounds.min_points,
      max_points: effectiveBounds.max_points,
      status: "open",
      finished_at: null,
    },
    teams,
    earnedCeiling,
    rows,
  };
}
