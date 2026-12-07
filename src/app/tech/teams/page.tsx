import type { Metadata } from "next";
import { TeamManagementView } from "@/components/tech/TeamManagementView";
import { listTeamsWithMembers } from "@/lib/teams/memberService";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Team Management",
};

export default async function TechTeamsPage() {
  const data = await listTeamsWithMembers();
  return <TeamManagementView initialData={data} />;
}
