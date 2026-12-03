import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { TeamShell } from "@/components/shells";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";
import { formatTeamLabel } from "@/lib/formatters";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TeamLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role === "tech" || session.teamNumber === null) {
    redirect("/tech/ranking");
  }

  const config = getConfig();
  const admin = getSupabaseAdminClient();
  const { data: team } = await admin
    .from("teams")
    .select("number, name")
    .eq("number", session.teamNumber)
    .maybeSingle();

  if (!team) {
    redirect("/");
  }

  return (
    <TeamShell
      eventName={config.settings.event_name}
      teamLabel={formatTeamLabel(team.number as number, team.name as string)}
      evaluationButton={
        <EvaluationBar href="/evaluate" config={getEvaluationClientConfig()} />
      }
    >
      {children}
    </TeamShell>
  );
}
