import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccessForm } from "@/components/access/AccessForm";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Access",
};

export default async function AccessPage() {
  const session = await getSession();
  if (session?.role === "tech") {
    redirect("/tech/ranking");
  }
  if (session?.role === "team") {
    redirect("/team");
  }

  const config = getConfig();
  const admin = getSupabaseAdminClient();
  const { data: teams } = await admin
    .from("teams")
    .select("number, name")
    .order("number", { ascending: true });

  const fallbackTeams = config.teams.map((t) => ({
    number: t.number,
    name: t.name,
  }));

  return (
    <AccessForm
      eventName={config.settings.event_name}
      technicalTeamLabel={config.settings.labels.technical_team}
      codeLength={config.access.code_length}
      teams={teams && teams.length > 0 ? teams : fallbackTeams}
    />
  );
}
