import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { teamLedgerReadCache } from "@/lib/cache/serverCache";
import { withPgQuery } from "@/lib/db/pg";
import { UI_TEXT } from "@/lib/i18n";
import { runWithPerf } from "@/lib/perf";
import { toNullableSafeInt, toSafeInt } from "@/lib/validation/ids";

interface TeamLedgerQueryRow {
  team_number: number | string | null;
  team_name: string | null;
  total: number | string | null;
  rank: number | string | null;
  movements: Array<{
    id: number | string;
    team_number: number | string;
    kind: string;
    points: number | string;
    status: string;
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
  }> | null;
}

export async function GET(request: Request) {
  return runWithPerf("GET /api/tech/movements", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const url = new URL(request.url);
    const teamParam = Number(url.searchParams.get("teamNumber"));
    if (!Number.isInteger(teamParam) || teamParam <= 0) {
      return NextResponse.json(
        { error: "Valid teamNumber query parameter is required." },
        { status: 400 },
      );
    }

    const cacheKey = String(teamParam);
    const cached = teamLedgerReadCache.get(cacheKey);
    if (cached) {
      return NextResponse.json(cached);
    }

    let row: TeamLedgerQueryRow | undefined;
    try {
      const result = await withPgQuery((client) =>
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
          [teamParam],
        ),
      );
      row = result.rows[0];
    } catch {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }

    if (!row || row.team_number == null) {
      return NextResponse.json({ error: "Team not found." }, { status: 404 });
    }

    const movements = (row.movements ?? []).map((m) => ({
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

    const payload = {
      teamNumber: toSafeInt(row.team_number),
      teamName: row.team_name ?? "",
      total: toSafeInt(row.total),
      rank: toSafeInt(row.rank, 1),
      movements,
    };

    teamLedgerReadCache.set(cacheKey, payload);
    return NextResponse.json(payload);
  });
}
