import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

const IMPLEMENTED_ACTIVITY_IDS = new Set([
  "on_time_checkin",
  "find_the_word",
  "shark_tank_pitch",
  "random_object_game",
  "secret_card_deduction",
]);

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [activitiesRes, teamsRes, movementsRes, statesRes] = await Promise.all([
    admin
      .from("activities")
      .select(
        "id, name, sort_order, rule_type, input_mode, min_points, max_points, status, finished_at",
      )
      .order("sort_order", { ascending: true }),
    admin.from("teams").select("number", { count: "exact", head: true }),
    admin
      .from("point_movements")
      .select("activity_id, team_number")
      .eq("kind", "activity")
      .eq("status", "active"),
    admin
      .from("activity_team_state")
      .select("activity_id, team_number, status")
      .in("status", ["scored", "absent"]),
  ]);

  if (
    activitiesRes.error ||
    teamsRes.error ||
    movementsRes.error ||
    statesRes.error
  ) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  const recordedByActivity = new Map<string, Set<number>>();
  for (const row of movementsRes.data ?? []) {
    if (!row.activity_id) continue;
    let set = recordedByActivity.get(row.activity_id);
    if (!set) {
      set = new Set<number>();
      recordedByActivity.set(row.activity_id, set);
    }
    set.add(row.team_number as number);
  }
  for (const row of statesRes.data ?? []) {
    let set = recordedByActivity.get(row.activity_id);
    if (!set) {
      set = new Set<number>();
      recordedByActivity.set(row.activity_id, set);
    }
    set.add(row.team_number as number);
  }

  const totalTeams = teamsRes.count ?? 0;
  const activities = (activitiesRes.data ?? []).map((act) => {
    const isAlwaysOpen = act.rule_type === "letters_words_counter";
    return {
      ...act,
      status: isAlwaysOpen ? ("open" as const) : act.status,
      finished_at: isAlwaysOpen ? null : act.finished_at,
      recordedCount: recordedByActivity.get(act.id)?.size ?? 0,
      totalTeams,
      screenReady: IMPLEMENTED_ACTIVITY_IDS.has(act.id),
    };
  });

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    totalTeams,
    activities,
  });
}
