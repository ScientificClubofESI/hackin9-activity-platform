import type { Metadata } from "next";
import { PresentationControlView } from "@/components/evaluations/PresentationControlView";
import { getPresentationsOverview } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Evaluations",
};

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
