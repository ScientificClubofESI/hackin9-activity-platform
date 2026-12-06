import type { Metadata } from "next";
import { TechEvaluateView } from "@/components/evaluations/TechEvaluateView";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Evaluate",
};

export default function TechEvaluationsRatePage() {
  const evalConfig = getEvaluationClientConfig();

  return <TechEvaluateView config={evalConfig} />;
}
