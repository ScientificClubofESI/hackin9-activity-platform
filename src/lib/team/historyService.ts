import "server-only";
import { teamHistoryReadCache } from "@/lib/cache/serverCache";
import { getConfig } from "@/lib/config/loader";
import { withPgQuery } from "@/lib/db/pg";
import type { RuleType } from "@/lib/rules/types";
import {
  resolveTeamPresentationOrder,
  type RawSlotOrderRow,
  type TeamPresentationOrder,
} from "@/lib/evaluations/presentationOrder";
import { toSafeInt } from "@/lib/validation/ids";
import {
  buildTeamHistoryViewModel,
  type RawTeamMovementRow,
  type TeamActivitySummaryRow,
  type TeamOtherEntryRow,
} from "./historyPresenter";

export interface TeamDashboardPayload {
  eventName: string;
  labels: {
    currency_short: string;
    currency_name: string;
    team: string;
  };
  team: {
    number: number;
    name: string;
  };
  members: Array<{ id: number; name: string }>;
  total: number;
  activities: TeamActivitySummaryRow[];
  otherEntries: TeamOtherEntryRow[];
  presentationOrder?: TeamPresentationOrder | null;
  loginStatus?: {
    failedAttempts: number;
    lockedUntil: string | null;
  };
}

interface TeamHistoryAggregateRow {
  team_row: {
    number: number;
    name: string;
    failed_attempts: number | null;
    locked_until: string | null;
  } | null;
  total_value: number | string | null;
  members: Array<{ id: number | string; name: string }> | null;
  activities: Array<{
    id: string;
    name: string;
    sort_order: number;
    rule_type: RuleType;
    params?: unknown;
  }> | null;
  all_teams: Array<{ number: number | string; name: string }> | null;
  movements: Array<{
    id: number | string;
    team_number: number;
    kind: RawTeamMovementRow["kind"];
    points: number | string;
    status: "active" | "cancelled";
    activity_id: string | null;
    label: string | null;
    result: Record<string, unknown> | null;
    entered_by: string;
    created_at: string;
    cancelled_by: string | null;
    cancelled_at: string | null;
    replaces_id: number | null;
  }> | null;
  team_presentation?: {
    status: "upcoming" | "current" | "finished" | null;
    extra_seconds: number | string | null;
  } | null;
  all_slots?: RawSlotOrderRow[] | null;
}

export async function getTeamHistoryData(
  teamNumber: number,
  options: { includeCancelled: boolean; includeLoginStatus?: boolean },
): Promise<TeamDashboardPayload | null> {
  const cacheKey = `${teamNumber}:${options.includeCancelled ? 1 : 0}:${options.includeLoginStatus ? 1 : 0}`;
  const cached = teamHistoryReadCache.get(cacheKey) as
    | TeamDashboardPayload
    | undefined;
  if (cached) {
    return cached;
  }

  const config = getConfig();

  const { rows } = await withPgQuery((client) =>
    client.query<TeamHistoryAggregateRow>(
      `
      WITH t AS (
        SELECT number, name, failed_attempts, locked_until
        FROM teams
        WHERE number = $1
      ),
      tot AS (
        SELECT total
        FROM team_totals
        WHERE team_number = $1
      ),
      mem AS (
        SELECT COALESCE(
          json_agg(json_build_object('id', id, 'name', name) ORDER BY id ASC),
          '[]'::json
        ) AS list
        FROM members
        WHERE team_number = $1
      ),
      act AS (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'id', id,
              'name', name,
              'sort_order', sort_order,
              'rule_type', rule_type,
              'params', params
            )
            ORDER BY sort_order ASC
          ),
          '[]'::json
        ) AS list
        FROM activities
      ),
      mov AS (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'id', id,
              'team_number', team_number,
              'kind', kind,
              'points', points,
              'status', status,
              'activity_id', activity_id,
              'label', label,
              'result', result,
              'entered_by', entered_by,
              'created_at', created_at,
              'cancelled_by', cancelled_by,
              'cancelled_at', cancelled_at,
              'replaces_id', replaces_id
            )
            ORDER BY created_at ASC, id ASC
          ),
          '[]'::json
        ) AS list
        FROM point_movements
        WHERE team_number = $1
      ),
      pres AS (
        SELECT status, extra_seconds
        FROM presentations
        WHERE team_number = $1
      ),
      slots_all AS (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'number', number,
              'start_time', to_char(start_time, 'HH24:MI'),
              'team_number', team_number,
              'origin', origin
            )
            ORDER BY start_time ASC, number ASC
          ),
          '[]'::json
        ) AS list
        FROM slots
      )
      SELECT
        (SELECT row_to_json(t) FROM t) AS team_row,
        (SELECT total FROM tot) AS total_value,
        (SELECT list FROM mem) AS members,
        (SELECT list FROM act) AS activities,
        (SELECT COALESCE(json_agg(json_build_object('number', number, 'name', name)), '[]'::json) FROM teams) AS all_teams,
        (SELECT list FROM mov) AS movements,
        (SELECT row_to_json(pres) FROM pres) AS team_presentation,
        (SELECT list FROM slots_all) AS all_slots
      `,
      [teamNumber],
    ),
  );

  const row = rows[0];
  if (!row || !row.team_row) {
    return null;
  }

  const activityRows = (row.activities ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    sort_order: Number(a.sort_order),
    rule_type: a.rule_type,
  }));

  const rawMovements: RawTeamMovementRow[] = (row.movements ?? []).map((m) => ({
    id: toSafeInt(m.id),
    team_number: toSafeInt(m.team_number),
    kind: m.kind,
    points: toSafeInt(m.points),
    status: m.status,
    activity_id: m.activity_id ?? null,
    label: m.label ?? null,
    title: null,
    result: m.result ?? null,
    entered_by: m.entered_by,
    created_at: m.created_at,
    cancelled_by: m.cancelled_by ?? null,
    cancelled_at: m.cancelled_at ?? null,
    replaces_id: m.replaces_id != null ? toSafeInt(m.replaces_id) : null,
  }));

  const teamNamesByNumber = new Map<number, string>();
  if (options.includeCancelled) {
    for (const t of row.all_teams ?? []) {
      teamNamesByNumber.set(toSafeInt(t.number), t.name);
    }
  }

  const viewModel = buildTeamHistoryViewModel({
    activities: activityRows,
    movements: rawMovements,
    includeCancelled: options.includeCancelled,
    includeTechDetails: options.includeCancelled,
    teamNamesByNumber,
  });

  const payload: TeamDashboardPayload = {
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    team: {
      number: toSafeInt(row.team_row.number),
      name: row.team_row.name,
    },
    members: (row.members ?? []).map((m) => ({
      id: toSafeInt(m.id),
      name: m.name,
    })),
    total:
      row.total_value != null
        ? toSafeInt(row.total_value)
        : config.scoring.starting_points,
    activities: viewModel.activities,
    otherEntries: viewModel.otherEntries,
    presentationOrder: resolveTeamPresentationOrder({
      teamNumber: toSafeInt(row.team_row.number),
      slots: row.all_slots ?? [],
      baseDurationMinutes:
        config.offers?.presentation_slot?.base_duration_minutes ?? 10,
      presentation: row.team_presentation ?? null,
    }),
    ...(options.includeLoginStatus
      ? {
          loginStatus: {
            failedAttempts: Number(row.team_row.failed_attempts ?? 0),
            lockedUntil: row.team_row.locked_until ?? null,
          },
        }
      : {}),
  };

  teamHistoryReadCache.set(cacheKey, payload);
  return payload;
}
