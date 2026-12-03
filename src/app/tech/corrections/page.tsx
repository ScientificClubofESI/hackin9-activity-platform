import type { Metadata } from "next";
import { CorrectionsView } from "@/components/tech/CorrectionsView";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Corrections",
};

export default async function TechCorrectionsPage() {
  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [teamsRes, activitiesRes] = await Promise.all([
    admin.from("teams").select("number, name").order("number", { ascending: true }),
    admin
      .from("activities")
      .select("id, name")
      .order("sort_order", { ascending: true }),
  ]);

  return (
    <CorrectionsView
      currencyShort={config.settings.labels.currency_short}
      teams={teamsRes.data ?? []}
      activities={activitiesRes.data ?? []}
    />
  );
}
