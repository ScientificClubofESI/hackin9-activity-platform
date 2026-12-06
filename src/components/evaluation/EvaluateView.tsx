"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, RefreshCw } from "lucide-react";
import {
  Alert,
  BrandLogo,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  LiveConnectionBadge,
  Textarea,
  startNavigationProgress,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import {
  countUnicodeCharacters,
  type EvaluationClientConfig,
} from "@/lib/evaluations/validation";
import { formatTeamLabel } from "@/lib/formatters";
import type { LiveConnectionState } from "@/lib/supabase/realtimeClient";
import {
  readEvalSentFlag,
  useEvaluationWindow,
  writeEvalSentFlag,
  type CurrentEvaluationResponse,
} from "./shared";

export interface EvaluateTopBarProps {
  onBack?: () => void;
  connectionState: LiveConnectionState;
  showConnectionStatus?: boolean;
}

/**
 * Centered 3-zone public evaluation top bar:
 * Back (left, first focusable), unmodified BrandLogo (true center), Live status (right).
 * Contains zero product/event copy and aligns on the max-w-3xl content axis.
 */
export function EvaluateTopBar({
  onBack,
  connectionState,
  showConnectionStatus = true,
}: EvaluateTopBarProps) {
  return (
    <header className="border-b border-[var(--color-border-dark)] bg-[var(--color-background)]">
      <div className="mx-auto grid w-full max-w-3xl grid-cols-[1fr_auto_1fr] items-center gap-[var(--space-2)] px-[var(--space-4)] py-[var(--space-4)] sm:gap-[var(--space-4)]">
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
      </div>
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
 * Communicates strictly with GET /api/evaluations/current and POST /api/evaluations
 * without touching sessions, cookies, or user-identifying metadata.
 */
export function EvaluateView({
  config,
  previewState,
  previewSent = false,
}: EvaluateViewProps) {
  const router = useRouter();
  const isPreview = previewState !== undefined;

  const [score, setScore] = useState<number | null>(null);
  const [justification, setJustification] = useState("");
  const [alreadySent, setAlreadySent] = useState(previewSent);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastOpenTeamRef = useRef<number | null>(null);

  const handleWindowData = useCallback(
    (next: CurrentEvaluationResponse) => {
      if (next.state === "open") {
        setAlreadySent(
          readEvalSentFlag(next.team.number, config.oneSubmissionPerDevice),
        );
        if (lastOpenTeamRef.current !== next.team.number) {
          lastOpenTeamRef.current = next.team.number;
          setJustSubmitted(false);
          setError(null);
          setScore(null);
          setJustification("");
        }
      } else {
        lastOpenTeamRef.current = null;
        setAlreadySent(false);
        setJustSubmitted(false);
        setError(null);
        setScore(null);
        setJustification("");
      }
    },
    [config.oneSubmissionPerDevice],
  );

  const handleWindowEvent = useCallback(() => {
    setJustSubmitted(false);
    setError(null);
  }, []);

  const { current, connectionState } = useEvaluationWindow({
    enabled: config.enabled,
    initialState: previewState ?? { state: "closed" },
    previewMode: isPreview,
    onWindowData: handleWindowData,
    onWindowEvent: handleWindowEvent,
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

  const isOpen = config.enabled && current.state === "open";
  const isSent =
    isOpen && ((isPreview ? previewSent : alreadySent) || justSubmitted);
  const scaleValues: number[] = [];
  for (let s = config.scale.min; s <= config.scale.max; s++) {
    scaleValues.push(s);
  }

  const trimmedLength = countUnicodeCharacters(justification.trim());

  async function submitEvaluation() {
    if (current.state !== "open" || submitting || isSent) return;

    if (isPreview) {
      setJustSubmitted(true);
      setAlreadySent(true);
      setScore(null);
      setJustification("");
      return;
    }

    setError(null);
    if (score === null) {
      setError(
        `Please select a score from ${config.scale.min} to ${config.scale.max}.`,
      );
      return;
    }

    const trimmed = justification.trim();
    const charCount = countUnicodeCharacters(trimmed);
    if (
      charCount < config.justification.min_length ||
      charCount > config.justification.max_length
    ) {
      setError(
        `Justification must be between ${config.justification.min_length} and ${config.justification.max_length} characters (currently ${charCount}).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch("/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: current.team.number,
          score,
          justification: trimmed,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        // Preserve score and justification so the participant can retry without losing text.
        setError(payload.error ?? "Unable to submit evaluation.");
        return;
      }

      writeEvalSentFlag(current.team.number, config.oneSubmissionPerDevice);
      setAlreadySent(true);
      setJustSubmitted(true);
      setScore(null);
      setJustification("");
    } catch {
      setError("Network error while sending evaluation. Your text was preserved.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={isPreview ? "" : "min-h-screen bg-[var(--color-background)]"}>
      {!isPreview ? (
        <EvaluateTopBar
          onBack={handleBack}
          connectionState={connectionState}
          showConnectionStatus={config.enabled}
        />
      ) : null}

      <main className={isPreview ? "space-y-4" : "mx-auto w-full max-w-3xl px-[var(--space-4)] py-[var(--space-6)]"}>
        {!isOpen ? (
          <Card>
            <EmptyState title="It's not yet time to evaluate." />
          </Card>
        ) : isSent ? (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="h-5 w-5 text-[var(--color-success)]"
                  aria-hidden="true"
                />
                <CardTitle dir="auto">
                  {formatTeamLabel(current.team.number, current.team.name)}
                </CardTitle>
              </div>
              <CardDescription>Anonymous presentation evaluation</CardDescription>
            </CardHeader>

            <Alert variant="success">
              {justSubmitted
                ? "Thank you! Your anonymous evaluation has been recorded."
                : `You have already submitted an evaluation for ${formatTeamLabel(current.team.number, current.team.name)}.`}
            </Alert>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle dir="auto">
                {`${formatTeamLabel(current.team.number, current.team.name)} is presenting`}
              </CardTitle>
              <CardDescription>
                Rate this presentation anonymously and provide brief constructive
                feedback.
              </CardDescription>
            </CardHeader>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitEvaluation();
              }}
              className="space-y-5"
            >
              <div>
                <p className="mb-2 text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                  {`Score (${config.scale.min}–${config.scale.max})`}
                </p>
                <div
                  className="flex flex-wrap gap-2.5"
                  role="radiogroup"
                  aria-label="Presentation score"
                >
                  {scaleValues.map((val) => {
                    const selected = score === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={submitting}
                        onClick={() => setScore(val)}
                        className={`min-h-12 min-w-12 rounded-[var(--radius-control)] border px-4 text-[var(--text-base)] font-bold tabular-nums transition-colors cursor-pointer disabled:opacity-50 ${
                          selected
                            ? "border-[var(--color-brand-cyan)] bg-[var(--color-brand-cyan)] text-[var(--color-text-dark)]"
                            : "border-[var(--color-border-dark)] bg-[var(--color-background)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                        }`}
                      >
                        {val}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Textarea
                label="Justification"
                placeholder="Write your constructive feedback (English, French, or Arabic)..."
                rows={4}
                dir="auto"
                disabled={submitting}
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                hint={`${trimmedLength} / ${config.justification.max_length} characters (min ${config.justification.min_length})`}
              />

              {error ? (
                <Alert variant="error">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>{error}</span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      loading={submitting}
                      onClick={() => void submitEvaluation()}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry</span>
                    </Button>
                  </div>
                </Alert>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  loading={submitting}
                >
                  Send
                </Button>
              </div>
            </form>
          </Card>
        )}
      </main>
    </div>
  );
}
