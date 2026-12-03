import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import { rankingReadCache } from "@/lib/cache/serverCache";
import { getConfig } from "@/lib/config/loader";
import { withPgQuery } from "@/lib/db/pg";
import { UI_TEXT } from "@/lib/i18n";
import { runWithPerf } from "@/lib/perf";
import { sortGlobalStandings } from "@/lib/ranking/utils";
import { toSafeInt } from "@/lib/validation/ids";

export const dynamic = "force-dynamic";

interface RankingSqlRow {
  team_number: number | string;
  name: string;
  total: number | string;
  rank: number | string;
  active_movements: number | string;
}

export async function GET() {
  return runWithPerf("GET /api/tech/ranking", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const cached = rankingReadCache.get("all");
    if (cached) {
      return NextResponse.json(cached, { headers: NO_STORE_HEADERS });
    }

    const config = getConfig();

    let rows: RankingSqlRow[];
    try {
      const result = await withPgQuery((client) =>
        client.query<RankingSqlRow>(
          `
          SELECT
            tt.team_number,
            tt.name,
            tt.total,
            tt.rank,
            COALESCE(pm.cnt, 0)::integer AS active_movements
          FROM team_totals tt
          LEFT JOIN (
            SELECT team_number, COUNT(*)::integer AS cnt
            FROM point_movements
            WHERE status = 'active'
            GROUP BY team_number
          ) pm ON pm.team_number = tt.team_number
          ORDER BY tt.rank ASC, tt.team_number ASC
          `,
        ),
      );
      rows = result.rows;
    } catch {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }

    const standings = sortGlobalStandings(
      rows.map((row) => ({
        teamNumber: toSafeInt(row.team_number),
        name: row.name,
        total: toSafeInt(row.total),
        rank: toSafeInt(row.rank, 1),
        activeMovements: toSafeInt(row.active_movements, 0),
      })),
    );

    const payload = {
      eventName: config.settings.event_name,
      labels: config.settings.labels,
      expectedMaxTotal: config.scoring.expected_max_total,
      standings,
    };

    rankingReadCache.set("all", payload);
    return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
  });
}
