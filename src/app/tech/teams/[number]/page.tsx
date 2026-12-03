import { notFound } from "next/navigation";
import { TeamDashboard } from "@/components/team/TeamDashboard";
import { getTeamHistoryData } from "@/lib/team/historyService";

export const dynamic = "force-dynamic";

export default async function TechTeamHistoryPage({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const { number } = await params;
  const teamNumber = Number(number);
  if (!Number.isInteger(teamNumber) || teamNumber <= 0) {
    notFound();
  }

  const data = await getTeamHistoryData(teamNumber, {
    includeCancelled: true,
  });
  if (!data) {
    notFound();
  }

  return <TeamDashboard initialData={data} readOnlyTechView />;
}
