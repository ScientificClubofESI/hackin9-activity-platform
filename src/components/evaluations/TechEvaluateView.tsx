"use client";

import { PageContainer } from "@/components/ui";
import { EvaluationForm } from "@/components/evaluation/EvaluationForm";
import type { CurrentEvaluationResponse } from "@/components/evaluation/shared";
import type { EvaluationClientConfig } from "@/lib/evaluations/validation";
import { EvaluationsNav } from "./EvaluationsNav";

export interface TechEvaluateViewProps {
  config: EvaluationClientConfig;
  previewState?: CurrentEvaluationResponse;
  previewSent?: boolean;
}

/**
 * Technical team Evaluate sub-tab (/tech/evaluations/rate).
 * Renders the exact same anonymous EvaluationForm inside TechShell without
 * passing organizer, team, or role metadata.
 */
export function TechEvaluateView({
  config,
  previewState,
  previewSent = false,
}: TechEvaluateViewProps) {
  return (
    <div className="space-y-5">
      <EvaluationsNav />
      <PageContainer variant="form" centered={false} withGutter={false}>
        <EvaluationForm
          config={config}
          previewState={previewState}
          previewSent={previewSent}
        />
      </PageContainer>
    </div>
  );
}
