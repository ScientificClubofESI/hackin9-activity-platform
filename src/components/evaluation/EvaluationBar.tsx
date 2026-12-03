"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, MessageSquare, Radio } from "lucide-react";
import { Alert, Badge, Button, Textarea } from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

interface EvaluationStatusResponse {
  enabled: boolean;
  state: "no_presentation" | "open" | "closed";
  teamNumber: number | null;
  teamName: string | null;
  scale: { min: number; max: number };
  justification: { min_length: number; max_length: number };
  oneSubmissionPerDevice: boolean;
}

function getSentStorageKey(teamNumber: number): string {
  return `hackin_eval_sent_${teamNumber}`;
}

export function EvaluationBar() {
  const [statusData, setStatusData] = useState<EvaluationStatusResponse | null>(
    null,
  );
  const [expanded, setExpanded] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [justification, setJustification] = useState("");
  const [alreadySent, setAlreadySent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const applyStatus = useCallback((data: EvaluationStatusResponse) => {
    setStatusData(data);

    if (data.teamNumber && data.oneSubmissionPerDevice) {
      try {
        const sent =
          window.localStorage.getItem(getSentStorageKey(data.teamNumber)) ===
          "1";
        setAlreadySent(sent);
      } catch {
        setAlreadySent(false);
      }
    } else {
      setAlreadySent(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function fetchStatus() {
      try {
        const res = await fetch("/api/evaluations/status", {
          cache: "no-store",
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as EvaluationStatusResponse;
        if (active) {
          applyStatus(data);
        }
      } catch {
        // Ignore transient fetch failures
      }
    }

    void fetchStatus();

    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "evaluation_window_updated" }, () => {
        setJustSubmitted(false);
        setError(null);
        void fetchStatus();
      })
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [applyStatus]);

  if (!statusData || !statusData.enabled) {
    return null;
  }

  const effectiveState: "no_presentation" | "open" | "sent" | "closed" =
    statusData.state === "no_presentation" || statusData.teamNumber === null
      ? "no_presentation"
      : statusData.state === "closed"
        ? "closed"
        : alreadySent || justSubmitted
          ? "sent"
          : "open";

  const scaleValues: number[] = [];
  for (let s = statusData.scale.min; s <= statusData.scale.max; s++) {
    scaleValues.push(s);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!statusData || statusData.teamNumber === null) return;

    setError(null);
    if (score === null) {
      setError(UI_TEXT.evaluationBar.invalidScore);
      return;
    }

    const trimmed = justification.trim();
    if (
      trimmed.length < statusData.justification.min_length ||
      trimmed.length > statusData.justification.max_length
    ) {
      setError(
        `${UI_TEXT.evaluationBar.invalidLengthPrefix} ${statusData.justification.min_length} ${UI_TEXT.evaluationBar.invalidLengthAnd} ${statusData.justification.max_length} ${UI_TEXT.evaluationBar.invalidLengthSuffix}`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/evaluations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: statusData.teamNumber,
          score,
          justification: trimmed,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      if (statusData.oneSubmissionPerDevice) {
        try {
          window.localStorage.setItem(
            getSentStorageKey(statusData.teamNumber),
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
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label={UI_TEXT.evaluationBar.barLabel}
      className="border-b border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
    >
      <div className="mx-auto w-full max-w-5xl px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[var(--text-sm)]">
            {effectiveState === "no_presentation" ? (
              <>
                <Badge variant="muted">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{UI_TEXT.evaluationBar.barLabel}</span>
                </Badge>
                <span className="text-[var(--color-text-muted)]">
                  {UI_TEXT.evaluationBar.noPresentation}
                </span>
              </>
            ) : null}

            {effectiveState === "open" ? (
              <>
                <Badge variant="open">
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{UI_TEXT.evaluationBar.windowOpenPrefix}</span>
                </Badge>
                <span className="font-bold text-[var(--color-text-primary)]">
                  {statusData.teamName
                    ? formatTeamLabel(statusData.teamNumber!, statusData.teamName)
                    : `Team ${statusData.teamNumber}`}
                </span>
              </>
            ) : null}

            {effectiveState === "sent" ? (
              <>
                <Badge variant="success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{UI_TEXT.evaluationBar.alreadySentPrefix}</span>
                </Badge>
                <span className="font-bold text-[var(--color-text-primary)]">
                  {statusData.teamName
                    ? formatTeamLabel(statusData.teamNumber!, statusData.teamName)
                    : `Team ${statusData.teamNumber}`}
                </span>
              </>
            ) : null}

            {effectiveState === "closed" ? (
              <>
                <Badge variant="closed">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{UI_TEXT.evaluationBar.windowClosedPrefix}</span>
                </Badge>
                <span className="font-bold text-[var(--color-text-muted)]">
                  {statusData.teamName
                    ? formatTeamLabel(statusData.teamNumber!, statusData.teamName)
                    : `Team ${statusData.teamNumber}`}
                </span>
              </>
            ) : null}
          </div>

          {effectiveState === "open" ? (
            <Button
              variant={expanded ? "secondary" : "primary"}
              size="sm"
              onClick={() => setExpanded((prev) => !prev)}
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              <span>
                {expanded
                  ? UI_TEXT.common.cancel
                  : UI_TEXT.evaluationBar.submitEvaluation}
              </span>
            </Button>
          ) : null}
        </div>

        {justSubmitted && effectiveState === "sent" ? (
          <div className="mt-2">
            <Alert variant="success">
              {UI_TEXT.evaluationBar.sentConfirmation}
            </Alert>
          </div>
        ) : null}

        {effectiveState === "open" && expanded ? (
          <form
            onSubmit={handleSubmit}
            className="mt-3 space-y-3 border-t border-[var(--color-border-dark)] pt-3"
          >
            <div>
              <p className="mb-1.5 text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                {UI_TEXT.evaluationBar.scoreLabel}
              </p>
              <div
                className="flex flex-wrap gap-2"
                role="radiogroup"
                aria-label={UI_TEXT.evaluationBar.scoreLabel}
              >
                {scaleValues.map((val) => {
                  const selected = score === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setScore(val)}
                      className={`min-h-11 min-w-11 rounded-[var(--radius-control)] border px-3 text-[var(--text-sm)] font-bold tabular-nums transition-colors cursor-pointer ${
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
              label={UI_TEXT.evaluationBar.justificationLabel}
              placeholder={UI_TEXT.evaluationBar.justificationPlaceholder}
              rows={3}
              dir="auto"
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              maxLength={statusData.justification.max_length}
              hint={`${justification.trim().length} / ${statusData.justification.max_length} ${UI_TEXT.evaluationBar.characterCount} (min ${statusData.justification.min_length})`}
            />

            {error ? <Alert variant="error">{error}</Alert> : null}

            <div className="flex justify-end">
              <Button type="submit" variant="primary" loading={submitting}>
                {submitting
                  ? UI_TEXT.evaluationBar.submitting
                  : UI_TEXT.evaluationBar.submitEvaluation}
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </section>
  );
}
