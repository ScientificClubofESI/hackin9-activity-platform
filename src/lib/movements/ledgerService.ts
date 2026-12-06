import "server-only";
import { isActivityHidden } from "@/lib/activities/customValidation";
import { teamLedgerReadCache } from "@/lib/cache/serverCache";
import { withPgQuery } from "@/lib/db/pg";
import { toNullableSafeInt, toSafeInt } from "@/lib/validation/ids";

export interface TeamLedgerMovement {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  status: "active" | "cancelled";
  title: string | null;
  result: Record<string, unknown> | null;
  entered_by: string;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
  activity_id: string | null;
  label: string | null;
  transfer_id: string | null;
  related_team: number | null;
  replaces_id: number | null;
}

export interface TeamMovementsLedger {
  teamNumber: number;
  teamName: string;
  total: number;
  rank: number;
  movements: TeamLedgerMovement[];
}

export interface CorrectionsBootstrapData {
  teams: Array<{ number: number; name: string }>;
  activities: Array<{ id: string; name: string }>;
  initialLedger: TeamMovementsLedger | null;
}

interface RawLedgerMovementRow {
  id: number | string;
  team_number: number | string;
  kind: TeamLedgerMovement["kind"];
  points: number | string;
  status: "active" | "cancelled";
  title: string | null;
  result: Record<string, unknown> | null;
  entered_by: string;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
  activity_id: string | null;
  label: string | null;
  transfer_id: string | null;
  related_team: number | string | null;
  replaces_id: number | string | null;
}

interface TeamLedgerQueryRow {
  team_number: number | string | null;
  team_name: string | null;
  total: number | string | null;
  rank: number | string | null;
  movements: RawLedgerMovementRow[] | null;
}

function normalizeMovements(
  rows: RawLedgerMovementRow[] | null | undefined,
): TeamLedgerMovement[] {
  return (rows ?? []).map((m) => ({
    id: toSafeInt(m.id),
    team_number: toSafeInt(m.team_number),
    kind: m.kind,
    points: toSafeInt(m.points),
    status: m.status,
    title: m.title,
    result: m.result,
    entered_by: m.entered_by,
    created_at: m.created_at,
    cancelled_by: m.cancelled_by,
    cancelled_at: m.cancelled_at,
    activity_id: m.activity_id ?? null,
    label: m.label ?? null,
    transfer_id: m.transfer_id ?? null,
    related_team: toNullableSafeInt(m.related_team),
    replaces_id: toNullableSafeInt(m.replaces_id),
  }));
}

export async function getTeamMovementsLedger(
  teamNumber: number,
): Promise<TeamMovementsLedger | null> {
  const cacheKey = String(teamNumber);
  const cached = teamLedgerReadCache.get(cacheKey) as
    | TeamMovementsLedger
    | undefined;
  if (cached) {
    return cached;
  }

  const { rows } = await withPgQuery((client) =>
    client.query<TeamLedgerQueryRow>(
      `
      WITH tt AS (
        SELECT team_number, name, total, rank
        FROM team_totals
        WHERE team_number = $1
      ),
      mov AS (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'id', th.id,
              'team_number', th.team_number,
              'kind', th.kind,
              'points', th.points,
              'status', th.status,
              'title', th.title,
              'result', th.result,
              'entered_by', th.entered_by,
              'created_at', th.created_at,
              'cancelled_by', th.cancelled_by,
              'cancelled_at', th.cancelled_at,
              'activity_id', pm.activity_id,
              'label', pm.label,
              'transfer_id', pm.transfer_id,
              'related_team', pm.related_team,
              'replaces_id', pm.replaces_id
            )
            ORDER BY th.created_at DESC, th.id DESC
          ),
          '[]'::json
        ) AS list
        FROM team_history th
        LEFT JOIN point_movements pm ON pm.id = th.id
        WHERE th.team_number = $1
      )
      SELECT
        (SELECT team_number FROM tt) AS team_number,
        (SELECT name FROM tt) AS team_name,
        (SELECT total FROM tt) AS total,
        (SELECT rank FROM tt) AS rank,
        (SELECT list FROM mov) AS movements
      `,
      [teamNumber],
    ),
  );

  const row = rows[0];
  if (!row || row.team_number == null) {
    return null;
  }

  const payload: TeamMovementsLedger = {
    teamNumber: toSafeInt(row.team_number),
    teamName: row.team_name ?? "",
    total: toSafeInt(row.total),
    rank: toSafeInt(row.rank, 1),
    movements: normalizeMovements(row.movements),
  };

  teamLedgerReadCache.set(cacheKey, payload);
  return payload;
}

export async function getCorrectionsBootstrapData(): Promise<CorrectionsBootstrapData> {
  const { rows } = await withPgQuery((client) =>
    client.query<{
      teams: Array<{ number: number; name: string }> | null;
      activities: Array<{ id: string; name: string; params?: unknown }> | null;
      first_total: {
        team_number: number | string;
        name: string;
        total: number | string;
        rank: number | string;
      } | null;
      movements: RawLedgerMovementRow[] | null;
    }>(
      `
      WITH t AS (
        SELECT number, name
        FROM teams
        ORDER BY number ASC
      ),
      first_t AS (
        SELECT number FROM t LIMIT 1
      ),
      a AS (
        SELECT id, name, params
        FROM activities
        ORDER BY sort_order ASC
      ),
      tt AS (
        SELECT tt.team_number, tt.name, tt.total, tt.rank
        FROM team_totals tt
        JOIN first_t ft ON ft.number = tt.team_number
        LIMIT 1
      ),
      mov AS (
        SELECT COALESCE(
          json_agg(
            json_build_object(
              'id', th.id,
              'team_number', th.team_number,
              'kind', th.kind,
              'points', th.points,
              'status', th.status,
              'title', th.title,
              'result', th.result,
              'entered_by', th.entered_by,
              'created_at', th.created_at,
              'cancelled_by', th.cancelled_by,
              'cancelled_at', th.cancelled_at,
              'activity_id', pm.activity_id,
              'label', pm.label,
              'transfer_id', pm.transfer_id,
              'related_team', pm.related_team,
              'replaces_id', pm.replaces_id
            )
            ORDER BY th.created_at DESC, th.id DESC
          ),
          '[]'::json
        ) AS list
        FROM team_history th
        LEFT JOIN point_movements pm ON pm.id = th.id
        WHERE th.team_number = (SELECT number FROM first_t)
      )
      SELECT
        COALESCE((SELECT json_agg(row_to_json(t)) FROM t), '[]'::json) AS teams,
        COALESCE((SELECT json_agg(row_to_json(a)) FROM a), '[]'::json) AS activities,
        (SELECT row_to_json(tt) FROM tt) AS first_total,
        (SELECT list FROM mov) AS movements
      `,
    ),
  );

  const row = rows[0];
  const teams = (row?.teams ?? []).map((t) => ({
    number: toSafeInt(t.number),
    name: t.name,
  }));
  const activities = (row?.activities ?? [])
    .filter((a) => !isActivityHidden(a.params))
    .map((a) => ({
      id: a.id,
      name: a.name,
    }));

  let initialLedger: TeamMovementsLedger | null = null;
  if (row?.first_total) {
    initialLedger = {
      teamNumber: toSafeInt(row.first_total.team_number),
      teamName: row.first_total.name ?? "",
      total: toSafeInt(row.first_total.total),
      rank: toSafeInt(row.first_total.rank, 1),
      movements: normalizeMovements(row.movements),
    };
    teamLedgerReadCache.set(String(initialLedger.teamNumber), initialLedger);
  }

  return { teams, activities, initialLedger };
}
