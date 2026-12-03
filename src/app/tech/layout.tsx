import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { TechShell } from "@/components/shells";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";

export const dynamic = "force-dynamic";

export default async function TechLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role !== "tech") {
    redirect("/team");
  }

  const config = getConfig();

  return (
    <TechShell
      eventName={config.settings.event_name}
      roleLabel={config.settings.labels.technical_team}
      evaluationBar={<EvaluationBar />}
    >
      {children}
    </TechShell>
  );
}
