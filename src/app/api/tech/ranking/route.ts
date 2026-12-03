import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { sortGlobalStandings } from "@/lib/ranking/utils";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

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
    const teamNum = row.team_number as number;
    movementCountByTeam.set(teamNum, (movementCountByTeam.get(teamNum) ?? 0) + 1);
  }

  const standings = sortGlobalStandings(
    (totalsRes.data ?? []).map((row) => ({
      teamNumber: row.team_number as number,
      name: row.name as string,
      total: row.total as number,
      rank: Number(row.rank),
      activeMovements: movementCountByTeam.get(row.team_number as number) ?? 0,
    })),
  );

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    expectedMaxTotal: config.scoring.expected_max_total,
    standings,
  });
}
