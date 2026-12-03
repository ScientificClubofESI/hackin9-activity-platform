import { NextResponse } from "next/server";
import { requireTeamSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export async function GET() {
  const auth = await requireTeamSession();
  if (!auth.ok) return auth.response;

  const config = getConfig();
  const teamNumber = auth.session.teamNumber;
  const admin = getSupabaseAdminClient();

  const [teamRes, membersRes, totalsRes, historyRes] = await Promise.all([
    admin
      .from("teams")
      .select("number, name")
      .eq("number", teamNumber)
      .maybeSingle(),
    admin
      .from("members")
      .select("id, name")
      .eq("team_number", teamNumber)
      .order("id", { ascending: true }),
    admin
      .from("team_totals")
      .select("team_number, name, total, rank")
      .eq("team_number", teamNumber)
      .maybeSingle(),
    admin
      .from("team_history")
      .select(
        "id, team_number, kind, points, status, title, result, entered_by, created_at, cancelled_by, cancelled_at",
      )
      .eq("team_number", teamNumber)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
  ]);

  if (teamRes.error || membersRes.error || totalsRes.error || historyRes.error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  if (!teamRes.data) {
    return NextResponse.json({ error: "Team not found." }, { status: 404 });
  }

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    team: teamRes.data,
    members: membersRes.data ?? [],
    total: totalsRes.data?.total ?? config.scoring.starting_points,
    history: historyRes.data ?? [],
  });
}
