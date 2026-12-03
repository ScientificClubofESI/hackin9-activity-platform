import { RankingView } from "@/components/tech/RankingView";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TechRankingPage() {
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

  const movementCountByTeam = new Map<number, number>();
  for (const row of movementsRes.data ?? []) {
    const teamNum = row.team_number as number;
    movementCountByTeam.set(teamNum, (movementCountByTeam.get(teamNum) ?? 0) + 1);
  }

  const standings = (totalsRes.data ?? []).map((row) => ({
    teamNumber: row.team_number as number,
    name: row.name as string,
    total: row.total as number,
    rank: Number(row.rank),
    activeMovements: movementCountByTeam.get(row.team_number as number) ?? 0,
  }));

  return (
    <RankingView
      initialData={{
        eventName: config.settings.event_name,
        labels: {
          currency_short: config.settings.labels.currency_short,
          team: config.settings.labels.team,
        },
        expectedMaxTotal: config.scoring.expected_max_total,
        standings,
      }}
    />
  );
}
