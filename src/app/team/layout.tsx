import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { getTeamNamingStatus } from "@/lib/teams/teamStatus";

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

  const status = await getTeamNamingStatus(session.teamNumber);
  if (!status) {
    redirect("/");
  }

  return <>{children}</>;
}
