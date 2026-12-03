import { notFound } from "next/navigation";
import { DesignShowcase } from "@/components/dev/DesignShowcase";

export const dynamic = "force-dynamic";

export default function DevDesignPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  return <DesignShowcase />;
}
