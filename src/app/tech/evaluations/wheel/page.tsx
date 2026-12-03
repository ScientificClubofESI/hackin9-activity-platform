import type { Metadata } from "next";
import { WheelView } from "@/components/evaluations/WheelView";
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
  const [{ screen }, snapshot] = await Promise.all([
    searchParams,
    getWheelSnapshot(),
  ]);

  return (
    <WheelView
      initialSnapshot={snapshot}
      initialBigScreen={screen === "1"}
    />
  );
}
