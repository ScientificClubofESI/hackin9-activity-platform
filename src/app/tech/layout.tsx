import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { TechShell } from "@/components/shells";
import { ORGANIZER_STORAGE_KEY } from "@/components/tech/OrganizerContext";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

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
  const admin = getSupabaseAdminClient();
  const [{ data: orgRows }, cookieStore] = await Promise.all([
    admin.from("organizers").select("name").order("name", { ascending: true }),
    cookies(),
  ]);

  const organizers = (orgRows ?? []).map((r) => r.name as string);
  const rawCookie = cookieStore.get(ORGANIZER_STORAGE_KEY)?.value ?? "";
  const decodedCookie = rawCookie ? decodeURIComponent(rawCookie) : "";
  const initialOrganizer = organizers.includes(decodedCookie)
    ? decodedCookie
    : "";

  return (
    <TechShell
      eventName={config.settings.event_name}
      roleLabel={config.settings.labels.technical_team}
      organizers={organizers}
      initialOrganizer={initialOrganizer}
      evaluationBar={<EvaluationBar config={getEvaluationClientConfig()} />}
    >
      {children}
    </TechShell>
  );
}
