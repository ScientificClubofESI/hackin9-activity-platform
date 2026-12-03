import { LiveEvaluationsView } from "@/components/evaluations/LiveEvaluationsView";
import { getConfig } from "@/lib/config/loader";
import { getTechEvaluationsLive } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export default async function TechEvaluationsLivePage() {
  const config = getConfig();
  const live = await getTechEvaluationsLive();

  return (
    <LiveEvaluationsView
      eventName={config.settings.event_name}
      initialScale={live.scale}
      initialTeams={live.teams}
      initialExportRows={live.exportRows}
    />
  );
}
