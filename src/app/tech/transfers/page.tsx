import type { Metadata } from "next";
import { TransfersView } from "@/components/tech/TransfersView";
import { getConfig } from "@/lib/config/loader";
import { getTransfersSnapshot } from "@/lib/transfers/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Transfers",
};

export default async function TechTransfersPage() {
  const config = getConfig();
  const initialSnapshot = await getTransfersSnapshot();

  return (
    <TransfersView
      initialSnapshot={initialSnapshot}
      currencyShort={config.settings.labels.currency_short}
    />
  );
}
