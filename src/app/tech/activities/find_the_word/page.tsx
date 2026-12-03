import { notFound } from "next/navigation";
import { FindTheWordView } from "@/components/tech/FindTheWordView";
import { getConfig } from "@/lib/config/loader";
import type { LettersWordsCounterParams } from "@/lib/rules";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function FindTheWordPage() {
  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [activityRes, teamsRes, organizersRes, movementsRes, stateRes] =
    await Promise.all([
      admin
        .from("activities")
        .select("id, name, min_points, max_points, status, params")
        .eq("id", "find_the_word")
        .maybeSingle(),
      admin
        .from("teams")
        .select("number, name")
        .order("number", { ascending: true }),
      admin
        .from("organizers")
        .select("id, name")
        .order("name", { ascending: true }),
      admin
        .from("point_movements")
        .select("id, team_number, points, result, entered_by, created_at")
        .eq("activity_id", "find_the_word")
        .eq("kind", "activity")
        .eq("status", "active")
        .order("team_number", { ascending: true }),
      admin
        .from("activity_team_state")
        .select("team_number, status")
        .eq("activity_id", "find_the_word"),
    ]);

  if (!activityRes.data) {
    notFound();
  }

  return (
    <FindTheWordView
      currencyShort={config.settings.labels.currency_short}
      activity={{
        id: activityRes.data.id,
        name: activityRes.data.name,
        min_points: activityRes.data.min_points,
        max_points: activityRes.data.max_points,
        status: activityRes.data.status,
        params: activityRes.data.params as LettersWordsCounterParams,
      }}
      teams={teamsRes.data ?? []}
      organizers={organizersRes.data ?? []}
      initialMovements={movementsRes.data ?? []}
      initialStates={stateRes.data ?? []}
    />
  );
}
