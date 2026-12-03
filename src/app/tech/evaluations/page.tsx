import { PresentationControlView } from "@/components/evaluations/PresentationControlView";
import { getPresentationsOverview } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export default async function TechEvaluationsControlPage() {
  const { baseDurationMinutes, presentations } =
    await getPresentationsOverview();

  return (
    <PresentationControlView
      initialPresentations={presentations}
      baseDurationMinutes={baseDurationMinutes}
    />
  );
}
