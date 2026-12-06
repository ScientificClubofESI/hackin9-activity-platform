import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { TeamSetupForm } from "@/components/team/TeamSetupForm";
import { getSession } from "@/lib/auth/session";
import { getTeamNamingStatus } from "@/lib/teams/teamStatus";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Choose Team Name",
};

export default async function TeamSetupPage() {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role === "tech" || session.teamNumber === null) {
    redirect("/tech/ranking");
  }

  const status = await getTeamNamingStatus(session.teamNumber);
  if (!status) {
    redirect("/");
  }
  if (!status.needsSetup) {
    redirect("/team");
  }

  return (
    <TeamSetupForm
      teamNumber={status.number}
      defaultNameTemplate={status.defaultNameTemplate}
    />
  );
}
