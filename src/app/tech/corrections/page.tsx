import type { Metadata } from "next";
import { CorrectionsView } from "@/components/tech/CorrectionsView";
import { getConfig } from "@/lib/config/loader";
import { getCorrectionsBootstrapData } from "@/lib/movements/ledgerService";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Corrections",
};

export default async function TechCorrectionsPage() {
  const config = getConfig();
  const { teams, activities, initialLedger } =
    await getCorrectionsBootstrapData();

  return (
    <CorrectionsView
      currencyShort={config.settings.labels.currency_short}
      teams={teams}
      activities={activities}
      initialLedger={initialLedger}
    />
  );
}
