import { PurchasesView } from "@/components/tech/PurchasesView";
import { getConfig } from "@/lib/config/loader";
import { getPurchasesSnapshot } from "@/lib/purchases/service";

export const dynamic = "force-dynamic";

export default async function TechPurchasesPage() {
  const config = getConfig();
  const initialSnapshot = await getPurchasesSnapshot();

  return (
    <PurchasesView
      initialSnapshot={initialSnapshot}
      currencyShort={config.settings.labels.currency_short}
    />
  );
}
