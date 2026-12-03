import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TeamDashboard } from "@/components/team/TeamDashboard";
import { getSession } from "@/lib/auth/session";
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

  return <TeamDashboard initialData={data} />;
}
