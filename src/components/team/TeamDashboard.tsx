"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Clock, History, Lock, Radio, RotateCcw, Users, WifiOff } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Table,
  type TableColumn,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import { formatAlgiersTime, formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { groupMovementChains } from "@/lib/movements/chains";
import type {
  ActivityMovementDetail,
  TeamActivitySummaryRow,
  TeamOtherEntryRow,
} from "@/lib/team/historyPresenter";
import type { TeamDashboardPayload } from "@/lib/team/historyService";

export interface TeamDashboardProps {
  initialData: TeamDashboardPayload;
  readOnlyTechView?: boolean;
  previewOnly?: boolean;
}

export function TeamDashboard({
  initialData,
  readOnlyTechView = false,
  previewOnly = false,
}: TeamDashboardProps) {
  const [data, setData] = useState<TeamDashboardPayload>(initialData);
  const [connectionState, setConnectionState] = useState<
    "live" | "reconnecting"
  >("live");
  const [resettingAttempts, setResettingAttempts] = useState(false);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const currencyShort = data.labels.currency_short;

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const endpoint = readOnlyTechView
        ? `/api/tech/teams/${data.team.number}`
        : "/api/team/history";
      const res = await fetch(endpoint, { cache: "no-store" });
      if (!res.ok) {
        setError("Failed to refresh team history.");
        return;
      }
      const payload = (await res.json()) as TeamDashboardPayload;
      setData(payload);
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    }
  }, [data.team.number, previewOnly, readOnlyTechView]);

  async function handleResetAttempts() {
    if (!readOnlyTechView || previewOnly || resettingAttempts) return;
    setResettingAttempts(true);
    setError(null);
    setResetSuccess(null);
    try {
      const res = await apiFetch(
        `/api/tech/teams/${data.team.number}/reset-attempts`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      setData((prev) => ({
        ...prev,
        loginStatus: { failedAttempts: 0, lockedUntil: null },
      }));
      setResetSuccess("Team login attempts and lockout timer reset.");
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setResettingAttempts(false);
    }
  }

  useEffect(() => {
    if (previewOnly) return;
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "ranking_updated" }, () => {
        void refresh();
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionState("live");
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnectionState("reconnecting");
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [previewOnly, refresh]);

  useEffect(() => {
    if (previewOnly) return;
    const pollMs = connectionState === "reconnecting" ? 2_000 : 15_000;
    const interval = setInterval(() => {
      void refresh();
    }, pollMs);
    return () => clearInterval(interval);
  }, [connectionState, previewOnly, refresh]);

  const activityColumns: TableColumn<TeamActivitySummaryRow>[] = [
    {
      key: "activity",
      header: "Activity",
      cell: (row) => (
        <span className="font-bold text-[var(--color-text-primary)]">
          {row.activityName}
        </span>
      ),
    },
    {
      key: "result",
      header: "Result",
      cell: (row) => (
        <span
          className={
            row.done
              ? "text-[var(--color-text-primary)]"
              : "text-[var(--color-text-muted)]"
          }
        >
          {row.resultText}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => (
        <Badge variant={row.done ? "open" : "muted"}>{row.statusLabel}</Badge>
      ),
    },
    {
      key: "points",
      header: currencyShort,
      align: "right",
      cell: (row) => {
        const sign = row.points > 0 ? "+" : "";
        return (
          <span
            className={`font-bold tabular-nums ${
              row.points > 0
                ? "text-[var(--color-success)]"
                : row.points < 0
                  ? "text-[var(--color-danger-border)]"
                  : "text-[var(--color-text-muted)]"
            }`}
          >
            {`${sign}${row.points} ${currencyShort}`}
          </span>
        );
      },
    },
  ];

  const otherColumns: TableColumn<TeamOtherEntryRow>[] = [
    {
      key: "time",
      header: "Time",
      cell: (row) => (
        <span
          className={`tabular-nums text-[var(--text-xs)] ${
            row.status === "cancelled"
              ? "line-through text-[var(--color-text-muted)]"
              : "text-[var(--color-text-muted)]"
          }`}
        >
          {formatAlgiersTime(row.createdAt)}
        </span>
      ),
    },
    {
      key: "entry",
      header: "Entry",
      cell: (row) => (
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`font-bold ${
                row.status === "cancelled"
                  ? "line-through text-[var(--color-text-muted)]"
                  : "text-[var(--color-text-primary)]"
              }`}
            >
              {row.title}
            </span>
            {row.status === "cancelled" ? (
              <Badge variant="danger">{UI_TEXT.team.cancelledBadge}</Badge>
            ) : null}
          </div>
          {row.detailText ? (
            <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
              {row.detailText}
            </p>
          ) : null}
          {readOnlyTechView && row.status === "cancelled" && row.cancelledBy ? (
            <p className="text-[var(--text-xs)] text-[var(--color-danger-border)]">
              {`Cancelled by ${row.cancelledBy} at ${formatAlgiersTime(row.cancelledAt)}`}
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "points",
      header: currencyShort,
      align: "right",
      cell: (row) => {
        const isCancelled = row.status === "cancelled";
        const sign = row.points > 0 ? "+" : "";
        return (
          <span
            className={`font-bold tabular-nums ${
              isCancelled
                ? "line-through text-[var(--color-text-muted)]"
                : row.points < 0
                  ? "text-[var(--color-danger-border)]"
                  : "text-[var(--color-success)]"
            }`}
          >
            {`${sign}${row.points} ${currencyShort}`}
          </span>
        );
      },
    },
  ];

  const hasAnyMovement =
    data.activities.some((a) => a.movements.length > 0) ||
    data.otherEntries.length > 0;

  return (
    <div className="space-y-5 pb-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {resetSuccess ? <Alert variant="success">{resetSuccess}</Alert> : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>
                {formatTeamLabel(data.team.number, data.team.name)}
              </CardTitle>
              <Badge variant={connectionState === "live" ? "open" : "muted"}>
                {connectionState === "live" ? (
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{connectionState === "live" ? "Live" : "Reconnecting"}</span>
              </Badge>
              {readOnlyTechView ? (
                <Badge variant="cyan">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  <span>Tech read-only</span>
                </Badge>
              ) : null}
              {readOnlyTechView && data.loginStatus?.lockedUntil ? (
                <Badge variant="danger">
                  {`Locked until ${formatAlgiersTime(data.loginStatus.lockedUntil)}`}
                </Badge>
              ) : readOnlyTechView &&
                (data.loginStatus?.failedAttempts ?? 0) > 0 ? (
                <Badge variant="warning">
                  {`Failed logins: ${data.loginStatus?.failedAttempts}`}
                </Badge>
              ) : null}
            </div>

            {readOnlyTechView && !previewOnly ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={resettingAttempts}
                  loadingText="Resetting..."
                  onClick={() => void handleResetAttempts()}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset login attempts</span>
                </Button>
                <Link
                  href="/tech/ranking"
                  className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Back to ranking</span>
                </Link>
              </div>
            ) : null}
          </div>
          <CardDescription>
            {readOnlyTechView
              ? "Technical read-only view including cancelled movements."
              : UI_TEXT.team.pageTitle}
          </CardDescription>
        </CardHeader>

        <div className="flex flex-wrap items-center gap-2 text-[var(--text-sm)] text-[var(--color-text-muted)]">
          <Users
            className="h-4 w-4 text-[var(--color-brand-cyan)]"
            aria-hidden="true"
          />
          <span className="font-bold text-[var(--color-text-primary)]">
            {UI_TEXT.team.membersLabel}:
          </span>
          <span>
            {data.members.length > 0
              ? data.members.map((m) => m.name).join(", ")
              : "No members configured"}
          </span>
        </div>
      </Card>

      {!hasAnyMovement ? (
        <Alert variant="info">
          No points recorded for this team yet. Activity results and exchanges
          will appear here automatically.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Activities</CardTitle>
          <CardDescription>
            All scheduled activities in order. Tap a row to inspect movement
            times and details.
          </CardDescription>
        </CardHeader>

        {data.activities.length === 0 ? (
          <EmptyState
            icon={<History className="h-7 w-7" aria-hidden="true" />}
            title="No activities configured"
          />
        ) : (
          <Table<TeamActivitySummaryRow>
            rows={data.activities}
            getRowKey={(row) => row.activityId}
            caption="Team activity summary"
            expandLabel="Show activity movements"
            columns={activityColumns}
            renderExpandedRow={(row) => {
              if (row.movements.length === 0) {
                return (
                  <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    No movement recorded for this activity yet.
                  </p>
                );
              }

              const chains = readOnlyTechView
                ? groupMovementChains<ActivityMovementDetail>(row.movements)
                : row.movements.map((m) => ({ head: m, olderRevisions: [] }));

              return (
                <div className="space-y-2">
                  {chains.map(({ head: m, olderRevisions }) => {
                    const isCancelled = m.status === "cancelled";
                    const sign = m.points > 0 ? "+" : "";
                    return (
                      <div
                        key={m.id}
                        className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-3 py-2 text-[var(--text-xs)]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-bold ${
                                  isCancelled
                                    ? "line-through text-[var(--color-text-muted)]"
                                    : "text-[var(--color-text-primary)]"
                                }`}
                              >
                                {m.label}
                              </span>
                              {m.resultText ? (
                                <span className="text-[var(--color-text-muted)]">
                                  · {m.resultText}
                                </span>
                              ) : null}
                              {isCancelled ? (
                                <Badge variant="danger">Cancelled</Badge>
                              ) : null}
                              {olderRevisions.length > 0 ? (
                                <Badge variant="muted">
                                  {`${olderRevisions.length + 1} revisions`}
                                </Badge>
                              ) : null}
                            </div>
                            <p className="flex flex-wrap items-center gap-2 text-[var(--color-text-muted)]">
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock className="h-3 w-3" aria-hidden="true" />
                                {formatAlgiersTime(m.createdAt)}
                              </span>
                              <span>· Entered by {m.enteredBy}</span>
                              {isCancelled && m.cancelledBy ? (
                                <span className="text-[var(--color-danger-border)]">
                                  {`· Cancelled by ${m.cancelledBy} at ${formatAlgiersTime(m.cancelledAt)}`}
                                </span>
                              ) : null}
                            </p>
                          </div>

                          <span
                            className={`font-bold tabular-nums ${
                              isCancelled
                                ? "line-through text-[var(--color-text-muted)]"
                                : m.points < 0
                                  ? "text-[var(--color-danger-border)]"
                                  : "text-[var(--color-success)]"
                            }`}
                          >
                            {`${sign}${m.points} ${currencyShort}`}
                          </span>
                        </div>

                        {olderRevisions.length > 0 ? (
                          <details className="border-t border-[var(--color-border-dark)] pt-2">
                            <summary className="cursor-pointer select-none font-bold text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]">
                              {`Previous revisions (${olderRevisions.length})`}
                            </summary>
                            <div className="mt-2 space-y-1.5 pl-3 border-l border-[var(--color-border-dark)]">
                              {olderRevisions.map((rev) => (
                                <div
                                  key={rev.id}
                                  className="flex flex-wrap items-center justify-between gap-2 text-[var(--color-text-muted)] opacity-70"
                                >
                                  <div className="space-y-0.5">
                                    <span className="line-through">
                                      {rev.label}
                                      {rev.resultText ? ` · ${rev.resultText}` : ""}
                                    </span>
                                    <p className="flex flex-wrap items-center gap-2">
                                      <span className="tabular-nums">
                                        {formatAlgiersTime(rev.createdAt)}
                                      </span>
                                      <span>· Entered by {rev.enteredBy}</span>
                                      {rev.cancelledBy ? (
                                        <span>
                                          {`· Cancelled by ${rev.cancelledBy} at ${formatAlgiersTime(rev.cancelledAt)}`}
                                        </span>
                                      ) : null}
                                    </p>
                                  </div>
                                  <span className="tabular-nums line-through">
                                    {`${rev.points > 0 ? "+" : ""}${rev.points} ${currencyShort}`}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </details>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              );
            }}
          />
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Manual entries, purchases & exchanges</CardTitle>
          <CardDescription>
            Chronological record of slot purchases, extra time upgrades,
            exchanges, and manual adjustments.
          </CardDescription>
        </CardHeader>

        {data.otherEntries.length === 0 ? (
          <EmptyState
            icon={<History className="h-7 w-7" aria-hidden="true" />}
            title="No purchases, exchanges, or manual entries yet"
          />
        ) : (
          <Table<TeamOtherEntryRow>
            rows={data.otherEntries}
            getRowKey={(row) => row.id}
            caption="Manual entries, purchases, and exchanges"
            columns={otherColumns}
          />
        )}
      </Card>

      <div className="sticky bottom-2 z-20 sm:static">
        <Card className="border-[var(--color-brand-cyan)]">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[var(--text-base)] font-bold text-[var(--color-text-primary)]">
              {UI_TEXT.team.totalLabel}
            </span>
            <span className="text-[var(--text-2xl)] font-bold tabular-nums text-[var(--color-brand-cyan)]">
              {`${data.total} ${currencyShort}`}
            </span>
          </div>
        </Card>
      </div>
    </div>
  );
}
