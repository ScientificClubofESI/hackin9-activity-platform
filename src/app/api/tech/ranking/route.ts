import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { sortGlobalStandings } from "@/lib/ranking/utils";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { toSafeInt } from "@/lib/validation/ids";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [totalsRes, movementsRes] = await Promise.all([
    admin
      .from("team_totals")
      .select("team_number, name, total, rank")
      .order("rank", { ascending: true })
      .order("team_number", { ascending: true }),
    admin
      .from("point_movements")
      .select("team_number")
      .eq("status", "active"),
  ]);

  if (totalsRes.error || movementsRes.error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  const movementCountByTeam = new Map<number, number>();
  for (const row of movementsRes.data ?? []) {
    const teamNum = toSafeInt(row.team_number);
    movementCountByTeam.set(teamNum, (movementCountByTeam.get(teamNum) ?? 0) + 1);
  }

  const standings = sortGlobalStandings(
    (totalsRes.data ?? []).map((row) => {
      const teamNumber = toSafeInt(row.team_number);
      return {
        teamNumber,
        name: row.name as string,
        total: toSafeInt(row.total),
        rank: toSafeInt(row.rank, 1),
        activeMovements: movementCountByTeam.get(teamNumber) ?? 0,
      };
    }),
  );

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    expectedMaxTotal: config.scoring.expected_max_total,
    standings,
  });
}
