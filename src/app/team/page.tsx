import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { TeamShell } from "@/components/shells";
import { TeamDashboard } from "@/components/team/TeamDashboard";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatTeamLabel,
  isDefaultTeamName,
} from "@/lib/formatters";
import { getTeamHistoryData } from "@/lib/team/historyService";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Team",
};

export default async function TeamPage() {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role === "tech" || session.teamNumber === null) {
    redirect("/tech/ranking");
  }

  const data = await getTeamHistoryData(session.teamNumber, {
    includeCancelled: false,
  });

  if (!data) {
    redirect("/");
  }

  const config = getConfig();
  const defaultNameTemplate =
    config.settings.teams?.default_name_template ?? DEFAULT_TEAM_NAME_TEMPLATE;

  if (isDefaultTeamName(data.team, defaultNameTemplate)) {
    redirect("/team/setup");
  }

  return (
    <TeamShell
      eventName={config.settings.event_name}
      teamLabel={formatTeamLabel(
        data.team.number,
        data.team.name,
        defaultNameTemplate,
      )}
      evaluationButton={
        <EvaluationBar href="/evaluate" config={getEvaluationClientConfig()} />
      }
    >
      <TeamDashboard
        initialData={data}
        defaultNameTemplate={defaultNameTemplate}
      />
    </TeamShell>
  );
}
