"use client";

import { useCallback, useRef, useState } from "react";
import { CheckCircle2, RefreshCw } from "lucide-react";
import {
  Alert,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Textarea,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import {
  countUnicodeCharacters,
  type EvaluationClientConfig,
} from "@/lib/evaluations/validation";
import { formatTeamLabel } from "@/lib/formatters";
import {
  readEvalSentFlag,
  useEvaluationWindow,
  writeEvalSentFlag,
  type CurrentEvaluationResponse,
} from "./shared";

export interface EvaluationFormProps {
  config: EvaluationClientConfig;
  /** Optional preview state for /dev/design or unit tests. */
  previewState?: CurrentEvaluationResponse;
  /** Optional initial sent override for /dev/design preview. */
  previewSent?: boolean;
}

/**
 * Shared anonymous presentation evaluation form used by both the public
 * `/evaluate` page and `/tech/evaluations/rate`.
 * Submits strictly to `POST /api/evaluations` with `credentials: "omit"`
 * and sends only `{ teamNumber, score, justification }`.
 */
export function EvaluationForm({
  config,
  previewState,
  previewSent = false,
}: EvaluationFormProps) {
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

  const { current } = useEvaluationWindow({
    enabled: config.enabled,
    initialState: previewState ?? { state: "closed" },
    previewMode: isPreview,
    onWindowData: handleWindowData,
    onWindowEvent: handleWindowEvent,
  });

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
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: current.team.number,
          score,
          justification: trimmed,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        // Preserve score and justification so the evaluator can retry without losing text.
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

  if (!isOpen) {
    return (
      <Card>
        <EmptyState title="It's not yet time to evaluate." />
      </Card>
    );
  }

  if (isSent) {
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <CheckCircle2
              className="h-5 w-5 shrink-0 text-[var(--color-success)]"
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
    );
  }

  return (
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
                      ? "border-[var(--color-brand-cyan)] bg-[var(--color-brand-cyan)] [background-image:var(--gradient-cta)] text-[var(--color-text-dark)] shadow-[var(--shadow-cyan-glow)]"
                      : "border-[var(--color-border-dark)] bg-[var(--color-surface-control)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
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
  );
}
