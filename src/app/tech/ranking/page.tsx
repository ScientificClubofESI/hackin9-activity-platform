import type { Metadata } from "next";
import { RankingView } from "@/components/tech/RankingView";
import { getConfig } from "@/lib/config/loader";
import { sortGlobalStandings } from "@/lib/ranking/utils";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { toSafeInt } from "@/lib/validation/ids";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ranking",
};

export default async function TechRankingPage({
  searchParams,
}: {
  searchParams: Promise<{ screen?: string }>;
}) {
  const [{ screen }, config] = await Promise.all([searchParams, getConfig()]);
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

  return (
    <RankingView
      key={screen === "1" ? "big-screen" : "normal"}
      initialBigScreen={screen === "1"}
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
