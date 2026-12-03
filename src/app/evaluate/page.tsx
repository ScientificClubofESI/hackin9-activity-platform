import type { Metadata } from "next";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { BrandLogo, Card, CardDescription, CardHeader, CardTitle } from "@/components/ui";
import { PRODUCT_NAME } from "@/lib/brand";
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
    <div className="min-h-screen bg-[var(--color-background)]">
      <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <BrandLogo variant="textual" height={28} />
            <div className="h-5 w-px bg-[var(--color-border-dark)]" />
            <span className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
              {`${PRODUCT_NAME} · ${config.settings.event_name}`}
            </span>
          </div>
        </div>
      </header>

      <EvaluationBar config={evalConfig} standalone />

      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <Card>
          <CardHeader className="mb-0">
            <CardTitle>Anonymous Presentation Evaluation</CardTitle>
            <CardDescription>
              No sign-in code is required. Evaluations are completely anonymous
              and open only while the current team&apos;s evaluation window is
              active.
            </CardDescription>
          </CardHeader>
        </Card>
      </main>
    </div>
  );
}
