import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccessForm } from "@/components/access/AccessForm";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { resolveConfigTeamName } from "@/lib/config/schema";
import { DEFAULT_TEAM_NAME_TEMPLATE } from "@/lib/formatters";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { getTeamNamingStatus } from "@/lib/teams/teamStatus";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Access",
};

export default async function AccessPage() {
  const session = await getSession();
  if (session?.role === "tech") {
    redirect("/tech/ranking");
  }
  if (session?.role === "team" && session.teamNumber !== null) {
    const status = await getTeamNamingStatus(session.teamNumber);
    if (status?.needsSetup) {
      redirect("/team/setup");
    }
    redirect("/team");
  }

  const config = getConfig();
  const defaultNameTemplate =
    config.settings.teams?.default_name_template ?? DEFAULT_TEAM_NAME_TEMPLATE;
  const admin = getSupabaseAdminClient();
  const { data: teams } = await admin
    .from("teams")
    .select("number, name")
    .order("number", { ascending: true });

  const fallbackTeams = config.teams.map((t) => ({
    number: t.number,
    name: resolveConfigTeamName(t, defaultNameTemplate),
  }));

  return (
    <AccessForm
      technicalTeamLabel={config.settings.labels.technical_team}
      codeLength={config.access.code_length}
      defaultNameTemplate={defaultNameTemplate}
      teams={teams && teams.length > 0 ? teams : fallbackTeams}
    />
  );
}
