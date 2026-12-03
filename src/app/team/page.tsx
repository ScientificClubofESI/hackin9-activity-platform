import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { TeamShell } from "@/components/shells";
import { TeamDashboard } from "@/components/team/TeamDashboard";
import { getSession } from "@/lib/auth/session";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";
import { formatTeamLabel } from "@/lib/formatters";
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

  return (
    <TeamShell
      eventName={data.eventName}
      teamLabel={formatTeamLabel(data.team.number, data.team.name)}
      evaluationBar={<EvaluationBar config={getEvaluationClientConfig()} />}
    >
      <TeamDashboard initialData={data} />
    </TeamShell>
  );
}
