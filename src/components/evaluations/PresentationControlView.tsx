"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Lock,
  Play,
  Radio,
  RotateCcw,
  Unlock,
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
  Table,
  type TableColumn,
} from "@/components/ui";
import type { PresentationRow } from "@/lib/evaluations/presentationsState";
import type { PresentationActionType } from "@/lib/evaluations/service";
import { apiFetch, markLocalMutation } from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { EvaluationsNav } from "./EvaluationsNav";

interface PendingAction {
  action: PresentationActionType;
  team: PresentationRow;
  title: string;
  message: string;
  confirmLabel: string;
  variant: "primary" | "danger";
}

export interface PresentationControlViewProps {
  initialPresentations: PresentationRow[];
  baseDurationMinutes: number;
}

export function PresentationControlView({
  initialPresentations,
  baseDurationMinutes,
}: PresentationControlViewProps) {
  const [presentations, setPresentations] =
    useState<PresentationRow[]>(initialPresentations);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/tech/presentations", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        presentations?: PresentationRow[];
      };
      if (data.presentations) {
        setPresentations(data.presentations);
      }
    } catch {
      // Transient background refresh failure is non-fatal
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "evaluation_window_updated" }, () => {
        void refresh();
      })
      .on("broadcast", { event: "evaluation_received" }, () => {
        void refresh();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  const currentTeam = presentations.find((p) => p.status === "current") ?? null;

  async function confirmPendingAction() {
    if (!pending) return;

    setError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      markLocalMutation("presentations");
      const res = await apiFetch("/api/tech/presentations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: pending.action,
          teamNumber: pending.team.teamNumber,
        }),
      });
      const data = (await res.json()) as {
        presentations?: PresentationRow[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        await refresh();
        setPending(null);
        return;
      }
      if (data.presentations) {
        setPresentations(data.presentations);
      }
      setSuccess(
        `Updated ${formatTeamLabel(pending.team.teamNumber, pending.team.teamName)}.`,
      );
      setPending(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
      setPending(null);
    } finally {
      setSubmitting(false);
    }
  }

  const columns: TableColumn<PresentationRow>[] = [
    {
      key: "team",
      header: "Team",
      cell: (row) => (
        <span className="font-bold text-[var(--color-text-primary)]">
          {formatTeamLabel(row.teamNumber, row.teamName)}
        </span>
      ),
    },
    {
      key: "slot",
      header: "Slot",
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
      key: "granted",
      header: "Granted time",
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
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="cyan">Current</Badge>
              <Badge variant={row.windowOpen ? "open" : "closed"}>
                {row.windowOpen ? "Window Open" : "Window Closed"}
              </Badge>
            </div>
          );
        }
        if (row.status === "finished") {
          return <Badge variant="open">Finished</Badge>;
        }
        return <Badge variant="muted">Upcoming</Badge>;
      },
    },
    {
      key: "count",
      header: "Evaluations",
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
      key: "actions",
      header: "Actions",
      align: "right",
      cell: (row) => {
        const label = formatTeamLabel(row.teamNumber, row.teamName);

        if (row.status === "upcoming") {
          return (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={Boolean(currentTeam) || submitting}
              onClick={() =>
                setPending({
                  action: "set_current",
                  team: row,
                  title: "Set team as current?",
                  message: `Mark ${label} as currently presenting? The evaluation window stays closed until you open it.`,
                  confirmLabel: "Set as current",
                  variant: "primary",
                })
              }
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Set as current</span>
            </Button>
          );
        }

        if (row.status === "current") {
          return (
            <div className="inline-flex flex-wrap justify-end gap-2">
              {row.windowOpen ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={submitting}
                  onClick={() =>
                    setPending({
                      action: "close_window",
                      team: row,
                      title: "Close evaluation window?",
                      message: `Stop accepting public evaluations for ${label}?`,
                      confirmLabel: "Close window",
                      variant: "danger",
                    })
                  }
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Close window</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={submitting}
                  onClick={() =>
                    setPending({
                      action: "open_window",
                      team: row,
                      title: "Open evaluation window?",
                      message: `Allow public audience and teams to submit anonymous evaluations for ${label}?`,
                      confirmLabel: "Open window",
                      variant: "primary",
                    })
                  }
                >
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open window</span>
                </Button>
              )}

              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={submitting}
                onClick={() =>
                  setPending({
                    action: "finish",
                    team: row,
                    title: "Finish presentation?",
                    message: `Mark ${label} as finished and close its evaluation window? Evaluations become available in Juror Mode.`,
                    confirmLabel: "Finish presentation",
                    variant: "danger",
                  })
                }
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Finish</span>
              </Button>
            </div>
          );
        }

        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={Boolean(currentTeam) || submitting}
            onClick={() =>
              setPending({
                action: "reopen",
                team: row,
                title: "Reopen finished presentation?",
                message: `Reopen ${label} as Current so its evaluation window can be opened again?`,
                confirmLabel: "Confirm reopen",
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

      <Card>
        <CardHeader className="mb-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Presentation & Window Control</CardTitle>
                <Badge variant={currentTeam?.windowOpen ? "open" : "muted"}>
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {currentTeam
                      ? currentTeam.windowOpen
                        ? `Window open: ${formatTeamLabel(currentTeam.teamNumber, currentTeam.teamName)}`
                        : `Current: ${formatTeamLabel(currentTeam.teamNumber, currentTeam.teamName)} (window closed)`
                      : "No active presenter"}
                  </span>
                </Badge>
              </div>
              <CardDescription>
                {`Base duration: ${baseDurationMinutes} min · Ordered by slot start time (teams without a slot appear last).`}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
      </Card>

      {error ? <Alert variant="error">{error}</Alert> : null}
      {success ? <Alert variant="success">{success}</Alert> : null}

      <Card>
        {presentations.length === 0 ? (
          <EmptyState title="No teams configured" />
        ) : (
          <Table<PresentationRow>
            rows={presentations}
            getRowKey={(row) => row.teamNumber}
            columns={columns}
            caption="Presentation schedule and evaluation window controls"
          />
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(pending)}
        onClose={() => {
          if (!submitting) setPending(null);
        }}
        onConfirm={() => void confirmPendingAction()}
        loading={submitting}
        variant={pending?.variant ?? "primary"}
        title={pending?.title ?? ""}
        message={pending?.message ?? ""}
        confirmLabel={pending?.confirmLabel ?? "Confirm"}
      />
    </div>
  );
}
