import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { AppHeader } from "@/components/layout/AppHeader";
import { TechNav } from "@/components/layout/TechNav";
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
    <div className="min-h-screen bg-[var(--color-background)]">
      <EvaluationBar />
      <AppHeader
        eventName={config.settings.event_name}
        roleLabel={config.settings.labels.technical_team}
      />
      <TechNav />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
