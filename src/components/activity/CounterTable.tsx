"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Info } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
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
  totalHp: number;
}

function formatFormulaDetail(
  row: CounterDisplayRow,
  pointsPerUnit: number,
  currencyShort: string,
): string {
  const digitWord = row.count === 1 ? "digit" : "digits";
  const base = `${row.count} ${digitWord} × ${pointsPerUnit} = ${row.points} ${currencyShort}`;
  return row.capped ? `${base} (capped)` : base;
}

export function CounterTable({
  initialSnapshot,
  currencyShort,
  previewOnly = false,
}: CounterTableProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<CounterSnapshot>(initialSnapshot);
  const [error, setError] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [closingActivity, setClosingActivity] = useState(false);

  const seqByTeamRef = useRef<Map<number, number>>(new Map());
  const lastServerRowByTeamRef = useRef<Map<number, CounterTeamRow>>(
    new Map(initialSnapshot.rows.map((r) => [r.teamNumber, r])),
  );

  const isFinished = snapshot.activity.status === "finished";
  const params = snapshot.activity.params;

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
              seq: nextSeq,
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          updatedRow?: CounterTeamRow;
          rows?: CounterTeamRow[];
          seq?: number;
          error?: string;
        };

        const effectiveSeq = typeof data.seq === "number" ? data.seq : nextSeq;
        if (seqByTeamRef.current.get(teamNumber) !== effectiveSeq) {
          return;
        }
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
        }
      } catch {
        if (seqByTeamRef.current.get(teamNumber) === nextSeq) {
          setError(UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setSnapshot((prev) => mergeCounterUpdatedRow(prev, rollbackRow));
          }
        }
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

  const handleCloseActivity = useCallback(async () => {
    if (previewOnly) {
      setError(null);
      setSnapshot((prev) => ({
        ...prev,
        activity: {
          ...prev.activity,
          status: "finished",
          finished_at: new Date().toISOString(),
        },
      }));
      setConfirmCloseOpen(false);
      return;
    }

    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      setConfirmCloseOpen(false);
      return;
    }

    setError(null);
    setClosingActivity(true);
    try {
      const scope = `activity:${snapshot.activity.id}`;
      markLocalMutation(scope);
      const res = await apiFetch(
        `/api/tech/activities/${snapshot.activity.id}/finish-counter`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ organizer }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      await refresh();
      setConfirmCloseOpen(false);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setClosingActivity(false);
    }
  }, [organizer, previewOnly, refresh, snapshot.activity.id]);

  const rows: CounterDisplayRow[] = snapshot.rows;
  const teamsWithDigits = rows.filter((r) => r.count >= 1).length;
  const progressLabel = `${teamsWithDigits}/${rows.length} teams with >= 1 digit`;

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
              disabled={!previewOnly && !organizer.trim()}
              onChange={(nextCount) =>
                void handleCountChange(row.teamNumber, nextCount)
              }
            />
          </div>
        ),
    },
    {
      key: "points",
      header: "Points",
      align: "right",
      cell: (row) => (
        <div className="inline-flex flex-wrap items-center justify-end gap-2">
          <span className="text-[var(--text-xs)] tabular-nums text-[var(--color-text-muted)]">
            {formatFormulaDetail(row, params.points_per_unit, currencyShort)}
          </span>
          <Badge variant={row.points > 0 ? "open" : "muted"} className="tabular-nums">
            {`${row.points > 0 ? "+" : ""}${row.points} ${currencyShort}`}
          </Badge>
        </div>
      ),
    },
    {
      key: "totalHp",
      header: "Total HP",
      align: "right",
      cell: (row) => (
        <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
          {`${row.totalHp} ${currencyShort}`}
        </span>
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

      <Alert variant="info">
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {`Points are added to the team total as soon as you change the digits. ${params.points_per_unit} ${currencyShort} per ${params.unit_label}, capped at ${params.cap_points} ${currencyShort} (0–${params.max_units}).`}
          </span>
        </div>
      </Alert>

      {!previewOnly && !isFinished && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <TeamActivityTable<CounterDisplayRow>
          readOnly={isFinished}
          rows={rows}
          columns={columns}
          caption={`${snapshot.activity.name} correct digits, points, and team total HP`}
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
                This activity is closed. To modify recorded HP, use Corrections.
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
                Optional end-of-event lock
              </p>
              <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                Closing freezes digit editing here while keeping all recorded HP
                active. Adjustments after closing go through Corrections.
              </p>
            </div>

            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={!previewOnly && !organizer.trim()}
              onClick={() => {
                setError(null);
                setConfirmCloseOpen(true);
              }}
            >
              Close activity
            </Button>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirmCloseOpen}
        onClose={() => {
          if (!closingActivity) {
            setConfirmCloseOpen(false);
          }
        }}
        onConfirm={() => void handleCloseActivity()}
        variant="primary"
        loading={closingActivity}
        title="Close activity?"
        message="Points are already saved to each team's live total. Closing freezes digit editing so future changes must go through Corrections."
        confirmLabel="Close activity"
      />
    </div>
  );
}
