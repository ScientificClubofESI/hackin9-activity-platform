import type { Metadata } from "next";
import { EvaluateView } from "@/components/evaluation/EvaluateView";
import { getConfig } from "@/lib/config/loader";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  let eventName = "";
  try {
    eventName = getConfig().settings.event_name;
  } catch {
    eventName = "";
  }

  return {
    title: eventName ? `Evaluate · ${eventName}` : "Evaluate",
  };
}

export default function PublicEvaluatePage() {
  const evalConfig = getEvaluationClientConfig();

  return <EvaluateView config={evalConfig} />;
}
