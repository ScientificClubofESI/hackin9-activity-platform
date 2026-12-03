import type { Metadata } from "next";
import { EvaluateView } from "@/components/evaluation/EvaluateView";
import { getConfig } from "@/lib/config/loader";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Evaluate",
};

export default function PublicEvaluatePage() {
  const config = getConfig();
  const evalConfig = getEvaluationClientConfig();

  return (
    <EvaluateView
      eventName={config.settings.event_name}
      config={evalConfig}
    />
  );
}
