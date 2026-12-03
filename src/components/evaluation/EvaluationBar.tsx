"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquare, Radio, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, Textarea } from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import {
  countUnicodeCharacters,
  type EvaluationClientConfig,
} from "@/lib/evaluations/validation";
import { formatTeamLabel } from "@/lib/formatters";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

type CurrentEvaluationResponse =
  | { state: "closed" }
  | { state: "open"; team: { number: number; name: string } };

function getSentStorageKey(teamNumber: number): string {
  return `hackpoints_eval_sent_${teamNumber}`;
}

function getLegacySentStorageKey(teamNumber: number): string {
  return `hackin_eval_sent_${teamNumber}`;
}

function readSentFlag(teamNumber: number, enabled: boolean): boolean {
  if (!enabled || typeof window === "undefined") return false;
  try {
    return (
      window.localStorage.getItem(getSentStorageKey(teamNumber)) === "1" ||
      window.localStorage.getItem(getLegacySentStorageKey(teamNumber)) === "1"
    );
  } catch {
    return false;
  }
}

export interface EvaluationBarProps {
  config: EvaluationClientConfig;
  standalone?: boolean;
}

export function EvaluationBar({
  config,
  standalone = false,
}: EvaluationBarProps) {
  const [current, setCurrent] = useState<CurrentEvaluationResponse>({
    state: "closed",
  });
  const [expanded, setExpanded] = useState(standalone);
  const [score, setScore] = useState<number | null>(null);
  const [justification, setJustification] = useState("");
  const [alreadySent, setAlreadySent] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyCurrent = useCallback(
    (data: CurrentEvaluationResponse) => {
      setCurrent(data);
      if (data.state === "open") {
        const sent = readSentFlag(data.team.number, config.oneSubmissionPerDevice);
        setAlreadySent(sent);
        if (standalone && !sent) {
          setExpanded(true);
        }
      } else {
        setAlreadySent(false);
        setJustSubmitted(false);
        setExpanded(false);
        setError(null);
      }
    },
    [config.oneSubmissionPerDevice, standalone],
  );

  useEffect(() => {
    if (!config.enabled) return;

    let active = true;

    async function fetchCurrent() {
      try {
        const res = await fetch("/api/evaluations/current", {
          cache: "no-store",
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as CurrentEvaluationResponse;
        if (active) {
          applyCurrent(data);
        }
      } catch {
        // Ignore transient background fetch failures
      }
    }

    void fetchCurrent();

    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "evaluation_window_updated" }, () => {
        setJustSubmitted(false);
        setError(null);
        void fetchCurrent();
      })
      .subscribe();

    const fallbackInterval = setInterval(() => {
      void fetchCurrent();
    }, 10_000);

    return () => {
      active = false;
      clearInterval(fallbackInterval);
      void supabase.removeChannel(channel);
    };
  }, [applyCurrent, config.enabled]);

  if (!config.enabled) {
    return null;
  }

  const isOpen = current.state === "open";
  const isSent = isOpen && (alreadySent || justSubmitted);
  const scaleValues: number[] = [];
  for (let s = config.scale.min; s <= config.scale.max; s++) {
    scaleValues.push(s);
  }

  const trimmedLength = countUnicodeCharacters(justification.trim());

  async function submitEvaluation() {
    if (current.state !== "open" || submitting) return;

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
        // Preserve score and justification so the user can retry without losing text.
        setError(payload.error ?? "Unable to submit evaluation.");
        return;
      }

      if (config.oneSubmissionPerDevice) {
        try {
          window.localStorage.setItem(
            getSentStorageKey(current.team.number),
            "1",
          );
        } catch {
          // Ignore storage restrictions
        }
      }

      setAlreadySent(true);
      setJustSubmitted(true);
      setExpanded(false);
      setScore(null);
      setJustification("");
    } catch {
      setError("Network error while sending evaluation. Your text was preserved.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label="Presentation evaluation"
      className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
    >
      <div className="mx-auto w-full max-w-5xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[var(--text-sm)]">
            {!isOpen ? (
              <>
                <Badge variant="muted">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Evaluation</span>
                </Badge>
                <span className="text-[var(--color-text-muted)]">
                  It&apos;s not yet time to evaluate.
                </span>
              </>
            ) : isSent ? (
              <>
                <Badge variant="success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Submitted</span>
                </Badge>
                <span className="font-bold text-[var(--color-text-primary)]">
                  {formatTeamLabel(current.team.number, current.team.name)}
                </span>
              </>
            ) : (
              <>
                <Badge variant="open">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Live</span>
                </Badge>
                <span className="font-bold text-[var(--color-text-primary)]">
                  {`${formatTeamLabel(current.team.number, current.team.name)} is presenting`}
                </span>
              </>
            )}
          </div>

          {isOpen && !isSent ? (
            <Button
              type="button"
              variant={expanded ? "secondary" : "primary"}
              size="md"
              onClick={() => setExpanded((prev) => !prev)}
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              <span>{expanded ? "Hide form" : "Evaluate"}</span>
            </Button>
          ) : null}
        </div>

        {isOpen && isSent ? (
          <div className="mt-2">
            <Alert variant="success">
              {justSubmitted
                ? "Thank you! Your anonymous evaluation has been recorded."
                : `You have already submitted an evaluation for ${formatTeamLabel(current.team.number, current.team.name)}.`}
            </Alert>
          </div>
        ) : null}

        {isOpen && !isSent && expanded ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitEvaluation();
            }}
            className="mt-3 space-y-4 border-t border-[var(--color-border-dark)] pt-3"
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
              rows={3}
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
                    loadingText="Retrying..."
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
                loadingText="Sending..."
              >
                Send
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}
