import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { AppHeader } from "@/components/layout/AppHeader";
import { TeamDashboard } from "@/components/team/TeamDashboard";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TeamPage() {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role === "tech" || session.teamNumber === null) {
    redirect("/tech/ranking");
  }

  const config = getConfig();
  const teamNumber = session.teamNumber;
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
      .select("total")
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

  if (!teamRes.data) {
    redirect("/");
  }

  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      <EvaluationBar />
      <AppHeader
        eventName={config.settings.event_name}
        roleLabel={`${config.settings.labels.team} ${teamRes.data.number}`}
        subtitle={teamRes.data.name}
      />
      <main>
        <TeamDashboard
          initialData={{
            eventName: config.settings.event_name,
            labels: config.settings.labels,
            team: teamRes.data,
            members: membersRes.data ?? [],
            total: totalsRes.data?.total ?? config.scoring.starting_points,
            history: historyRes.data ?? [],
          }}
        />
      </main>
    </div>
  );
}
