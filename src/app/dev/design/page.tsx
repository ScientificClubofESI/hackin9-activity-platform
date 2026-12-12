import { notFound } from "next/navigation";
import { DesignShowcase, type DesignShowcaseOfferConfig } from "@/components/dev/DesignShowcase";
import { getConfig } from "@/lib/config/loader";

export const dynamic = "force-dynamic";

function loadOfferPreviewConfig(): DesignShowcaseOfferConfig | undefined {
  try {
    const config = getConfig();
    return {
      slotPrice: config.offers.presentation_slot.price,
      baseDurationMinutes: config.offers.presentation_slot.base_duration_minutes,
      extraTimeTiers: config.offers.extra_time.tiers.map((tier) => ({
        addedSeconds: tier.added_seconds,
        totalCost: tier.total_cost,
      })),
    };
  } catch {
    return undefined;
  }
}

export default function DevDesignPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  return <DesignShowcase offerConfig={loadOfferPreviewConfig()} />;
}
