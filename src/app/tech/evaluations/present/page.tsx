import type { Metadata } from "next";
import { JurorPresentView } from "@/components/evaluations/JurorPresentView";
import { getJurorPresentations } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Juror Review",
};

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
