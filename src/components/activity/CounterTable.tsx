"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Counter,
  type TableColumn,
} from "@/components/ui";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import type {
  CounterSnapshot,
  CounterTeamRow,
} from "@/lib/activities/counterState";
import {
  applyOptimisticCounterChange,
  mergeCounterUpdatedRow,
} from "@/lib/activities/optimistic";
import {
  apiFetch,
  markLocalMutation,
  shouldSkipRealtimeEcho,
} from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { ActivityHeader } from "./ActivityHeader";
import {
  ConfirmationScreen,
  type ConfirmationEntry,
} from "./ConfirmationScreen";
import { TeamActivityTable, type TeamActivityRowBase } from "./TeamActivityTable";

export interface CounterTableProps {
  initialSnapshot: CounterSnapshot;
  currencyShort: string;
  previewOnly?: boolean;
}

interface CounterDisplayRow extends TeamActivityRowBase {
  count: number;
  points: number;
  rawPoints: number;
  capped: boolean;
}

function formatLiveFormula(
  row: CounterDisplayRow,
  pointsPerUnit: number,
  currencyShort: string,
): string {
  const digitWord = row.count === 1 ? "digit" : "digits";
  const base = `${row.count} ${digitWord} × ${pointsPerUnit} = ${row.points}`;
  return row.capped ? `${base} ${currencyShort} (capped)` : `${base} ${currencyShort}`;
}

export function CounterTable({
  initialSnapshot,
  currencyShort,
  previewOnly = false,
}: CounterTableProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<CounterSnapshot>(initialSnapshot);
  const [pendingTeams, setPendingTeams] = useState<Set<number>>(
    () => new Set(),
  );
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submittingFinish, setSubmittingFinish] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const seqByTeamRef = useRef<Map<number, number>>(new Map());
  const lastServerRowByTeamRef = useRef<Map<number, CounterTeamRow>>(
    new Map(initialSnapshot.rows.map((r) => [r.teamNumber, r])),
  );

  const isFinished = snapshot.activity.status === "finished";
  const params = snapshot.activity.params;
  const effectiveOrganizer = previewOnly
    ? organizer || "Organizer Preview"
    : organizer;

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch(
        `/api/tech/activities/${snapshot.activity.id}/counter`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const next = (await res.json()) as CounterSnapshot;
      lastServerRowByTeamRef.current = new Map(
        next.rows.map((r) => [r.teamNumber, r]),
      );
      setSnapshot(next);
    } catch {
      // Transient background refresh failure is non-fatal
    }
  }, [previewOnly, snapshot.activity.id]);

  useEffect(() => {
    if (previewOnly) return;
    const scope = `activity:${snapshot.activity.id}`;
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "activity_state_updated" }, (msg) => {
        const payload = msg.payload as { activityId?: string } | undefined;
        if (!payload?.activityId || payload.activityId === snapshot.activity.id) {
          if (shouldSkipRealtimeEcho(scope)) return;
          void refresh();
        }
      })
      .on("broadcast", { event: "ranking_updated" }, (msg) => {
        const payload = msg.payload as { activityId?: string } | undefined;
        if (!payload?.activityId || payload.activityId === snapshot.activity.id) {
          if (shouldSkipRealtimeEcho(scope)) return;
          void refresh();
        }
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [previewOnly, refresh, snapshot.activity.id]);

  const handleCountChange = useCallback(
    async (teamNumber: number, nextCount: number) => {
      if (isFinished) return;

      const clampedCount = Math.max(0, Math.min(params.max_units, nextCount));

      if (previewOnly) {
        setError(null);
        setSnapshot((prev) =>
          applyOptimisticCounterChange(prev, teamNumber, clampedCount),
        );
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const nextSeq = (seqByTeamRef.current.get(teamNumber) ?? 0) + 1;
      seqByTeamRef.current.set(teamNumber, nextSeq);
      const rollbackRow = lastServerRowByTeamRef.current.get(teamNumber);

      setError(null);
      setPendingTeams((prev) => {
        const next = new Set(prev);
        next.add(teamNumber);
        return next;
      });
      setSnapshot((prev) =>
        applyOptimisticCounterChange(prev, teamNumber, clampedCount),
      );

      const scope = `activity:${snapshot.activity.id}`;
      markLocalMutation(scope);

      try {
        const res = await apiFetch(
          `/api/tech/activities/${snapshot.activity.id}/counter-state`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizer,
              teamNumber,
              count: clampedCount,
            }),
          },
        );
        const data = (await res.json()) as Partial<CounterSnapshot> & {
          updatedRow?: CounterTeamRow;
          error?: string;
        };
        if (seqByTeamRef.current.get(teamNumber) !== nextSeq) {
          return;
        }
        if (!res.ok) {
          setError(data.error ?? UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setSnapshot((prev) => mergeCounterUpdatedRow(prev, rollbackRow));
          } else {
            void refresh();
          }
          return;
        }
        if (data.updatedRow) {
          lastServerRowByTeamRef.current.set(teamNumber, data.updatedRow);
          setSnapshot((prev) => mergeCounterUpdatedRow(prev, data.updatedRow!));
          markLocalMutation(scope);
        } else if (data.rows) {
          const authoritative = data as CounterSnapshot;
          lastServerRowByTeamRef.current = new Map(
            authoritative.rows.map((r) => [r.teamNumber, r]),
          );
          setSnapshot(authoritative);
          markLocalMutation(scope);
        }
      } catch {
        if (seqByTeamRef.current.get(teamNumber) === nextSeq) {
          setError(UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setSnapshot((prev) => mergeCounterUpdatedRow(prev, rollbackRow));
          }
        }
      } finally {
        setPendingTeams((prev) => {
          const next = new Set(prev);
          next.delete(teamNumber);
          return next;
        });
      }
    },
    [
      isFinished,
      organizer,
      params.max_units,
      previewOnly,
      refresh,
      snapshot.activity.id,
    ],
  );

  const handleConfirmFinish = useCallback(async () => {
    if (previewOnly) {
      setFinishError(null);
      setSnapshot((prev) => ({
        ...prev,
        activity: {
          ...prev.activity,
          status: "finished",
          finished_at: new Date().toISOString(),
        },
      }));
      setConfirming(false);
      return;
    }

    if (!organizer.trim()) {
      setFinishError(UI_TEXT.tech.organizerRequired);
      return;
    }

    setFinishError(null);
    setSubmittingFinish(true);
    try {
      markLocalMutation(`activity:${snapshot.activity.id}`);
      const res = await apiFetch(
        `/api/tech/activities/${snapshot.activity.id}/finish-counter`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ organizer }),
        },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFinishError(data.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      await refresh();
      setConfirming(false);
    } catch {
      setFinishError(UI_TEXT.common.unexpectedError);
    } finally {
      setSubmittingFinish(false);
    }
  }, [organizer, previewOnly, refresh, snapshot.activity.id]);

  const rows: CounterDisplayRow[] = snapshot.rows;
  const teamsWithDigits = rows.filter((r) => r.count >= 1).length;
  const progressLabel = `${teamsWithDigits}/${rows.length} teams with >= 1 digit`;

  const confirmationEntries: ConfirmationEntry[] = rows.map((row) => ({
    teamNumber: row.teamNumber,
    teamName: row.teamName,
    resultSummary: `${row.count}`,
    points: row.points,
  }));

  if (confirming) {
    return (
      <div className="space-y-5">
        <ActivityHeader
          name={snapshot.activity.name}
          ruleType={snapshot.activity.rule_type}
          params={snapshot.activity.params}
          minPoints={snapshot.activity.min_points}
          maxPoints={snapshot.activity.max_points}
          currencyShort={currencyShort}
          status={snapshot.activity.status}
          recordedCount={teamsWithDigits}
          totalTeams={rows.length}
          progressLabel={progressLabel}
        />

        <ConfirmationScreen
          title={`Confirm ${snapshot.activity.name}`}
          description="Teams with at least 1 correct digit receive an active HP movement. Teams with 0 digits keep no movement."
          resultHeader="Digits"
          entries={confirmationEntries}
          currencyShort={currencyShort}
          organizerName={effectiveOrganizer}
          submitting={submittingFinish}
          error={finishError}
          onConfirm={() => void handleConfirmFinish()}
          onBack={() => {
            if (!submittingFinish) {
              setFinishError(null);
              setConfirming(false);
            }
          }}
        />
      </div>
    );
  }

  const columns: TableColumn<CounterDisplayRow>[] = [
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
      key: "digits",
      header: "Correct digits",
      cell: (row) =>
        isFinished ? (
          <span className="font-bold tabular-nums text-[var(--color-text-primary)]">
            {`${row.count}/${params.max_units}`}
          </span>
        ) : (
          <div className="min-w-[160px] max-w-[200px]">
            <Counter
              label={`Correct digits for ${formatTeamLabel(row.teamNumber, row.teamName)}`}
              hideLabel
              value={row.count}
              min={0}
              max={params.max_units}
              disabled={
                pendingTeams.has(row.teamNumber) ||
                (!previewOnly && !organizer.trim())
              }
              onChange={(nextCount) =>
                void handleCountChange(row.teamNumber, nextCount)
              }
            />
          </div>
        ),
    },
    {
      key: "points",
      header: "Live points",
      align: "right",
      cell: (row) => (
        <div className="inline-flex flex-wrap items-center justify-end gap-2">
          <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
            {formatLiveFormula(row, params.points_per_unit, currencyShort)}
          </span>
          <Badge variant={row.points > 0 ? "open" : "muted"} className="tabular-nums">
            {`${row.points > 0 ? "+" : ""}${row.points} ${currencyShort}`}
          </Badge>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <ActivityHeader
        name={snapshot.activity.name}
        ruleType={snapshot.activity.rule_type}
        params={snapshot.activity.params}
        minPoints={snapshot.activity.min_points}
        maxPoints={snapshot.activity.max_points}
        currencyShort={currencyShort}
        status={snapshot.activity.status}
        recordedCount={teamsWithDigits}
        totalTeams={rows.length}
        progressLabel={progressLabel}
        action={
          previewOnly ? undefined : (
            <Link
              href="/tech/activities"
              className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{UI_TEXT.common.back}</span>
            </Link>
          )
        }
      />

      {!previewOnly && !isFinished && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <TeamActivityTable<CounterDisplayRow>
          readOnly={isFinished}
          rows={rows}
          columns={columns}
          caption={`${snapshot.activity.name} correct digits and live points`}
        />
      </Card>

      {isFinished ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
              <CheckCircle2
                className="h-4 w-4 text-[var(--color-success)]"
                aria-hidden="true"
              />
              <span>
                Activity finished. To modify scores, use Corrections.
              </span>
            </div>
            {!previewOnly ? (
              <Link
                href="/tech/corrections"
                className="inline-flex min-h-10 items-center rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
              >
                Open Corrections
              </Link>
            ) : null}
          </div>
        </Card>
      ) : (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                Finish activity and award HP
              </p>
              <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                {`${teamsWithDigits} team(s) with at least 1 digit will receive active HP movements. Teams with 0 digits keep no movement.`}
              </p>
            </div>

            <Button
              type="button"
              variant="primary"
              size="lg"
              disabled={
                pendingTeams.size > 0 || (!previewOnly && !organizer.trim())
              }
              onClick={() => {
                setFinishError(null);
                setConfirming(true);
              }}
            >
              Finish activity
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
