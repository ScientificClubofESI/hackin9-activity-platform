import { JurorPresentView } from "@/components/evaluations/JurorPresentView";
import { getJurorPresentations } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export default async function TechEvaluationsPresentPage() {
  const payload = await getJurorPresentations();

  return (
    <JurorPresentView
      eventName={payload.eventName}
      scale={payload.scale}
      teams={payload.teams}
    />
  );
}
