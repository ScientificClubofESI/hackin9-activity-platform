"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Disc3,
  Play,
  Radio,
  RotateCcw,
  SkipForward,
  Star,
  Undo2,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  LiveConnectionBadge,
  Table,
  type TableColumn,
} from "@/components/ui";
import type { PresentationRow } from "@/lib/evaluations/presentationsState";
import type { PresentationActionType } from "@/lib/evaluations/service";
import type { WheelSnapshot } from "@/lib/wheel/wheelState";
import { apiFetch, markLocalMutation } from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import { EvaluationsNav } from "./EvaluationsNav";

interface PendingConfirmation {
  action: PresentationActionType;
  team: PresentationRow;
  title: string;
  message: string;
  confirmLabel: string;
  variant: "primary" | "danger";
}

export interface PresentationControlViewProps {
  initialPresentations: PresentationRow[];
  initialWheel: WheelSnapshot;
  baseDurationMinutes: number;
}

export function PresentationControlView({
  initialPresentations,
  initialWheel,
  baseDurationMinutes,
}: PresentationControlViewProps) {
  const [presentations, setPresentations] =
    useState<PresentationRow[]>(initialPresentations);
  const [wheel, setWheel] = useState<WheelSnapshot>(initialWheel);
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/tech/presentations", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        presentations?: PresentationRow[];
        wheel?: WheelSnapshot;
      };
      if (data.presentations) {
        setPresentations(data.presentations);
      }
      if (data.wheel) {
        setWheel(data.wheel);
      }
    } catch {
      // Transient background refresh failure is non-fatal
    }
  }, []);

  const connectionState = useRealtimeChannel({
    events: [
      "evaluation_window_updated",
      "evaluation_received",
      "ranking_updated",
      "activity_state_updated",
    ],
    onEvent: () => {
      void refresh();
    },
    onSync: () => {
      void refresh();
    },
  });

  const currentTeam = presentations.find((p) => p.status === "current") ?? null;
  const nextUpcomingTeam =
    presentations.find((p) => p.status === "upcoming") ?? null;
  const drawComplete =
    wheel.slotDrawDone ||
    (wheel.totalSlotsCount > 0 && wheel.remainingSlotsCount === 0);

  async function executeAction(
    action: PresentationActionType,
    team?: PresentationRow,
  ) {
    if (submitting) return;
    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      markLocalMutation("presentations");
      const bodyPayload =
        action === "start_next"
          ? { action: "start_next" }
          : {
              action,
              teamNumber: team?.teamNumber,
            };

      const res = await apiFetch("/api/tech/presentations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json()) as {
        presentations?: PresentationRow[];
        wheel?: WheelSnapshot;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        await refresh();
        return;
      }
      if (data.presentations) {
        setPresentations(data.presentations);
      }
      if (data.wheel) {
        setWheel(data.wheel);
      }
      const targetLabel = team
        ? formatTeamLabel(team.teamNumber, team.teamName)
        : "next presentation";
      setSuccess(
        action === "finish"
          ? `Finished ${targetLabel}. Evaluations closed.`
          : action === "cancel_start"
            ? `Cancelled start for ${targetLabel}.`
            : action === "reopen"
              ? `Reopened ${targetLabel}. Evaluations are open.`
              : `Started ${targetLabel}. Evaluations are open.`,
      );
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setSubmitting(false);
      setPending(null);
    }
  }

  function requestFinish(row: PresentationRow) {
    const label = formatTeamLabel(row.teamNumber, row.teamName);
    setPending({
      action: "finish",
      team: row,
      title: "Finish presentation?",
      message: `Finish the presentation of ${label}? Evaluations will close.`,
      confirmLabel: "Finish presentation",
      variant: "danger",
    });
  }

  const columns: TableColumn<PresentationRow>[] = [
    {
      key: "position",
      header: "Position",
      cell: (row) => (
        <span className="font-semibold tabular-nums text-[var(--color-text-primary)]">
          {`#${row.position}`}
        </span>
      ),
    },
    {
      key: "time",
      header: "Time",
      cell: (row) => (
        <span
          className={`tabular-nums ${
            row.slotStartTime
              ? "text-[var(--color-text-primary)]"
              : "text-[var(--color-text-muted)]"
          }`}
        >
          {row.slotLabel}
        </span>
      ),
    },
    {
      key: "team",
      header: "Team",
      cell: (row) => (
        <span dir="auto" className="font-medium text-[var(--color-text-primary)]">
          {formatTeamLabel(row.teamNumber, row.teamName)}
        </span>
      ),
    },
    {
      key: "granted",
      header: "Time granted",
      cell: (row) => (
        <span className="tabular-nums text-[var(--color-text-muted)]">
          {row.grantedTimeLabel}
        </span>
      ),
    },
    {
      key: "state",
      header: "State",
      cell: (row) => {
        if (row.status === "current") {
          return <Badge variant="cyan">Presenting</Badge>;
        }
        if (row.status === "finished") {
          return <Badge variant="open">Finished</Badge>;
        }
        return <Badge variant="muted">Upcoming</Badge>;
      },
    },
    {
      key: "evaluations",
      header: "Evaluations received",
      cell: (row) => (
        <Badge
          variant={row.status === "current" ? "cyan" : "muted"}
          className="tabular-nums"
        >
          {row.evaluationCount}
        </Badge>
      ),
    },
    {
      key: "action",
      header: "Action",
      align: "right",
      cell: (row) => {
        const label = formatTeamLabel(row.teamNumber, row.teamName);

        if (row.status === "upcoming") {
          const isOutOfOrder =
            Boolean(nextUpcomingTeam) &&
            row.teamNumber !== nextUpcomingTeam?.teamNumber;
          return (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={Boolean(currentTeam) || submitting}
              onClick={() => {
                if (isOutOfOrder) {
                  setPending({
                    action: "start",
                    team: row,
                    title: "Start out of order?",
                    message: "This team is not next in the order. Start anyway?",
                    confirmLabel: "Start presentation",
                    variant: "primary",
                  });
                } else {
                  void executeAction("start", row);
                }
              }}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Start presentation</span>
            </Button>
          );
        }

        if (row.status === "current") {
          return (
            <div className="inline-flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={submitting}
                onClick={() => requestFinish(row)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Finish presentation</span>
              </Button>
              {row.evaluationCount === 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void executeAction("cancel_start", row)}
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel start</span>
                </Button>
              ) : null}
            </div>
          );
        }

        return (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={Boolean(currentTeam) || submitting}
            onClick={() =>
              setPending({
                action: "reopen",
                team: row,
                title: "Reopen finished presentation?",
                message: `Reopen ${label}? Its presentation will become current and evaluations will open again.`,
                confirmLabel: "Reopen",
                variant: "danger",
              })
            }
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reopen</span>
          </Button>
        );
      },
    },
  ];

  return (
    <div className="space-y-5">
      <EvaluationsNav />

      {/* Top card: Now presenting */}
      <Card>
        <CardHeader className="mb-0">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Now presenting</CardTitle>
                <LiveConnectionBadge state={connectionState} />
                {currentTeam ? (
                  <Badge variant="open">
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Evaluations open</span>
                  </Badge>
                ) : null}
              </div>

              {currentTeam ? (
                <div className="space-y-1">
                  <p className="text-[var(--text-xl)] font-semibold tracking-[var(--tracking-heading)] text-[var(--color-text-primary)]">
                    {formatTeamLabel(
                      currentTeam.teamNumber,
                      currentTeam.teamName,
                    )}
                  </p>
                  <p className="text-[var(--text-sm)] tabular-nums text-[var(--color-text-muted)]">
                    {`Position #${currentTeam.position} · ${currentTeam.slotLabel} · Time granted: ${currentTeam.grantedTimeLabel} · Evaluations received: ${currentTeam.evaluationCount}`}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-[var(--text-base)] font-medium text-[var(--color-text-primary)]">
                    No presentation in progress
                  </p>
                  <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    {!drawComplete
                      ? `Presentation order wheel has ${wheel.remainingSlotsCount} slot(s) remaining. Complete the wheel to enable Start next presentation, or start a specific team from the table.`
                      : nextUpcomingTeam
                        ? `Next in order: #${nextUpcomingTeam.position} · ${formatTeamLabel(nextUpcomingTeam.teamNumber, nextUpcomingTeam.teamName)} (${nextUpcomingTeam.slotLabel} · ${nextUpcomingTeam.grantedTimeLabel})`
                        : "Every team has finished presenting."}
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {currentTeam ? (
                <>
                  <Link
                    href="/tech/evaluations/rate"
                    className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-5 py-2.5 text-[var(--text-sm)] font-semibold text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-surface-hover)]"
                  >
                    <Star className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Rate this team</span>
                  </Link>
                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    disabled={submitting}
                    onClick={() => requestFinish(currentTeam)}
                  >
                    <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span>Finish presentation</span>
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="lg"
                  disabled={
                    !drawComplete || !nextUpcomingTeam || submitting
                  }
                  onClick={() =>
                    void executeAction(
                      "start_next",
                      nextUpcomingTeam ?? undefined,
                    )
                  }
                >
                  <SkipForward className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>Start next presentation</span>
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
      </Card>

      {error ? <Alert variant="error">{error}</Alert> : null}
      {success ? <Alert variant="success">{success}</Alert> : null}

      {/* Unified Presentation Order & Control Table */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Presentation order</CardTitle>
                {drawComplete ? (
                  <Badge variant="open">Draw complete</Badge>
                ) : (
                  <Badge variant="muted" className="tabular-nums">
                    {`${wheel.remainingSlotsCount} slot(s) remaining`}
                  </Badge>
                )}
              </div>
              <CardDescription>
                {`Base duration: ${baseDurationMinutes} min · Starting a presentation opens evaluations automatically; finishing closes them.`}
              </CardDescription>
            </div>

            {!drawComplete ? (
              <Link
                href="/tech/evaluations/wheel"
                className="inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-5 py-2.5 text-[var(--text-sm)] font-semibold text-[var(--color-text-dark)] transition-colors hover:brightness-95"
              >
                <Disc3 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Open the wheel</span>
              </Link>
            ) : null}
          </div>
        </CardHeader>

        {presentations.length === 0 ? (
          <EmptyState title="No teams configured" />
        ) : (
          <Table<PresentationRow>
            rows={presentations}
            getRowKey={(row) => row.teamNumber}
            columns={columns}
            caption="Teams in presentation order"
          />
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(pending)}
        onClose={() => {
          if (!submitting) setPending(null);
        }}
        onConfirm={() => {
          if (pending) {
            void executeAction(pending.action, pending.team);
          }
        }}
        loading={submitting}
        variant={pending?.variant ?? "primary"}
        title={pending?.title ?? ""}
        message={pending?.message ?? ""}
        confirmLabel={pending?.confirmLabel ?? "Confirm"}
      />
    </div>
  );
}
