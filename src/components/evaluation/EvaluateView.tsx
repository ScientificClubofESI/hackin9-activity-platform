"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import {
  BrandLogo,
  Button,
  LiveConnectionBadge,
  PageContainer,
  startNavigationProgress,
} from "@/components/ui";
import type { EvaluationClientConfig } from "@/lib/evaluations/validation";
import type { LiveConnectionState } from "@/lib/supabase/realtimeClient";
import { EvaluationForm } from "./EvaluationForm";
import { useEvaluationWindow, type CurrentEvaluationResponse } from "./shared";

export interface EvaluateTopBarProps {
  onBack?: () => void;
  connectionState: LiveConnectionState;
  showConnectionStatus?: boolean;
}

/**
 * Centered 3-zone public evaluation top bar:
 * Back (left, first focusable), unmodified BrandLogo (true center), Live status (right).
 * Contains zero product/event copy and aligns on the PageContainer form axis.
 */
export function EvaluateTopBar({
  onBack,
  connectionState,
  showConnectionStatus = true,
}: EvaluateTopBarProps) {
  return (
    <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-header)] backdrop-blur-md">
      <PageContainer
        variant="form"
        className="grid grid-cols-[1fr_auto_1fr] items-center gap-[var(--space-2)] py-[var(--space-4)] sm:gap-[var(--space-4)]"
      >
        <Button
          type="button"
          variant="secondary"
          size="md"
          aria-label="Back"
          onClick={onBack}
          className="min-w-11 justify-self-start px-[var(--space-3)] sm:px-[var(--space-5)]"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Back</span>
        </Button>

        <div className="inline-flex min-h-11 shrink-0 items-center justify-center justify-self-center">
          <BrandLogo variant="textual" height={28} />
        </div>

        <div className="flex shrink-0 items-center justify-self-end">
          {showConnectionStatus ? (
            <LiveConnectionBadge state={connectionState} compactOnMobile />
          ) : null}
        </div>
      </PageContainer>
    </header>
  );
}

export interface EvaluateViewProps {
  config: EvaluationClientConfig;
  /** Optional preview state for /dev/design or unit tests. */
  previewState?: CurrentEvaluationResponse;
  /** Optional initial sent override for /dev/design preview. */
  previewSent?: boolean;
}

/**
 * Public, completely anonymous participant evaluation view (/evaluate).
 * Renders the top navigation bar and the shared anonymous EvaluationForm.
 */
export function EvaluateView({
  config,
  previewState,
  previewSent = false,
}: EvaluateViewProps) {
  const router = useRouter();
  const isPreview = previewState !== undefined;

  const { connectionState } = useEvaluationWindow({
    enabled: config.enabled,
    initialState: previewState ?? { state: "closed" },
    previewMode: isPreview,
  });

  function handleBack() {
    if (isPreview) return;
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
      return;
    }
    startNavigationProgress();
    router.push("/");
  }

  return (
    <div className={isPreview ? "" : "min-h-screen bg-transparent"}>
      {!isPreview ? (
        <EvaluateTopBar
          onBack={handleBack}
          connectionState={connectionState}
          showConnectionStatus={config.enabled}
        />
      ) : null}

      {isPreview ? (
        <main className="space-y-4">
          <EvaluationForm
            config={config}
            previewState={previewState}
            previewSent={previewSent}
          />
        </main>
      ) : (
        <PageContainer as="main" variant="form" className="py-[var(--space-6)]">
          <EvaluationForm
            config={config}
            previewState={previewState}
            previewSent={previewSent}
          />
        </PageContainer>
      )}
    </div>
  );
}
