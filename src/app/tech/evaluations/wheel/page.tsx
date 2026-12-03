import type { Metadata } from "next";
import { WheelView } from "@/components/evaluations/WheelView";
import { getConfig } from "@/lib/config/loader";
import { getWheelSnapshot } from "@/lib/wheel/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Order Wheel",
};

export default async function TechEvaluationsWheelPage({
  searchParams,
}: {
  searchParams: Promise<{ screen?: string }>;
}) {
  const [{ screen }, config, snapshot] = await Promise.all([
    searchParams,
    getConfig(),
    getWheelSnapshot(),
  ]);

  return (
    <WheelView
      initialSnapshot={snapshot}
      eventName={config.settings.event_name}
      initialBigScreen={screen === "1"}
    />
  );
}
