"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import {
  Alert,
  Card,
  Counter,
  Select,
  Switch,
  type SelectOption,
  type TableColumn,
} from "@/components/ui";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import type {
  CounterSnapshot,
  CounterTeamRow,
} from "@/lib/activities/counterState";
import {
  applyOptimisticSimpleCounterChange,
  applyOptimisticTargetCounterChange,
  mergeCounterUpdatedRow,
} from "@/lib/activities/optimistic";
import {
  apiFetch,
  markLocalMutation,
  shouldSkipRealtimeEcho,
} from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { isTargetedCappedCounter } from "@/lib/rules";
import { formatCappedCounterScale } from "@/lib/rules/format";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import { ActivityHeader } from "./ActivityHeader";
import {
  ActivityPointsCell,
  formatActivityCeilingNote,
} from "./ActivityPointsCell";
import { TeamActivityTable, type TeamActivityRowBase } from "./TeamActivityTable";

export interface CounterTableProps {
  initialSnapshot: CounterSnapshot;
  currencyShort: string;
  previewOnly?: boolean;
}

interface CounterDisplayRow extends CounterTeamRow, TeamActivityRowBase {}

const UNASSIGNED_TARGET_KEY = "unassigned";

function formatCalculationText(
  row: CounterDisplayRow,
  pointsPerUnit: number,
  currencyShort: string,
): string {
  const digitWord = row.totalDigits === 1 ? "digit" : "digits";
  const base = `${row.totalDigits} ${digitWord} × ${pointsPerUnit} = ${row.computedPoints} ${currencyShort}`;
  return row.activityCapped ? `${base} (activity cap)` : base;
}

export function CounterTable({
  initialSnapshot,
  currencyShort,
  previewOnly = false,
}: CounterTableProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<CounterSnapshot>(initialSnapshot);
  const [selectedTargetByTeam, setSelectedTargetByTeam] = useState<
    Record<number, string>
  >({});
  const [expandedKeys, setExpandedKeys] = useState<Set<string | number>>(
    () =>
      new Set(
        initialSnapshot.rows
          .filter((r) => r.totalDigits > 0)
          .map((r) => r.teamNumber),
      ),
  );
  const [error, setError] = useState<string | null>(null);

  const seqByTargetKeyRef = useRef<Map<string, number>>(new Map());
  const inFlightByTeamRef = useRef<Map<number, number>>(new Map());
  const inFlightCountRef = useRef(0);
  const lastServerRowByTeamRef = useRef<Map<number, CounterTeamRow>>(
    new Map(initialSnapshot.rows.map((r) => [r.teamNumber, r])),
  );

  const params = snapshot.activity.params;
  const isTargeted = isTargetedCappedCounter(params);
  const isSimpleToggle = !isTargeted && params.max_units === 1;
  const ceilingNote = formatActivityCeilingNote(
    snapshot.earnedCeiling,
    currencyShort,
  );

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch(
        `/api/tech/activities/${snapshot.activity.id}/counter`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const next = (await res.json()) as CounterSnapshot;
      if (inFlightCountRef.current === 0) {
        lastServerRowByTeamRef.current = new Map(
          next.rows.map((r) => [r.teamNumber, r]),
        );
        setSnapshot(next);
      }
    } catch {
      // Transient background refresh failure is non-fatal
    }
  }, [previewOnly, snapshot.activity.id]);

  useRealtimeChannel({
    enabled: !previewOnly,
    events: ["activity_state_updated", "ranking_updated"],
    onEvent: (_event, payload) => {
      const activityId =
        typeof payload.activityId === "string" ? payload.activityId : undefined;
      if (!activityId || activityId === snapshot.activity.id) {
        if (shouldSkipRealtimeEcho(`activity:${snapshot.activity.id}`)) return;
        void refresh();
      }
    },
    onSync: () => {
      void refresh();
    },
  });

  const handleSelectTarget = useCallback(
    (teamNumber: number, targetKey: string) => {
      setSelectedTargetByTeam((prev) => ({
        ...prev,
        [teamNumber]: targetKey,
      }));
    },
    [],
  );

  const handleToggleExpand = useCallback((key: string | number) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleTargetCountChange = useCallback(
    async (teamNumber: number, targetKey: string, nextCount: number) => {
      if (!targetKey) return;

      const targetTeam =
        targetKey === UNASSIGNED_TARGET_KEY ? null : Number(targetKey);
      if (targetTeam !== null && (!Number.isInteger(targetTeam) || targetTeam === teamNumber)) {
        return;
      }

      const currentRow = snapshot.rows.find((r) => r.teamNumber === teamNumber);
      const maxForTarget =
        targetTeam === null ? (currentRow?.legacyCount ?? 0) : params.max_units;
      const clampedCount = Math.max(0, Math.min(maxForTarget, nextCount));

      if (previewOnly) {
        setError(null);
        setSnapshot((prev) =>
          applyOptimisticTargetCounterChange(
            prev,
            teamNumber,
            targetTeam,
            clampedCount,
          ),
        );
        if (clampedCount > 0) {
          setExpandedKeys((prev) => {
            const next = new Set(prev);
            next.add(teamNumber);
            return next;
          });
        }
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const targetSeqKey = `${teamNumber}:${targetKey}`;
      const nextSeq = (seqByTargetKeyRef.current.get(targetSeqKey) ?? 0) + 1;
      seqByTargetKeyRef.current.set(targetSeqKey, nextSeq);
      inFlightByTeamRef.current.set(
        teamNumber,
        (inFlightByTeamRef.current.get(teamNumber) ?? 0) + 1,
      );
      inFlightCountRef.current += 1;

      const rollbackRow = lastServerRowByTeamRef.current.get(teamNumber);

      setError(null);
      setSnapshot((prev) =>
        applyOptimisticTargetCounterChange(
          prev,
          teamNumber,
          targetTeam,
          clampedCount,
        ),
      );
      if (clampedCount > 0) {
        setExpandedKeys((prev) => {
          const next = new Set(prev);
          next.add(teamNumber);
          return next;
        });
      }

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
              targetTeam,
              count: clampedCount,
              seq: nextSeq,
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          updatedRow?: CounterTeamRow;
          seq?: number;
          error?: string;
        };

        const effectiveSeq = typeof data.seq === "number" ? data.seq : nextSeq;
        if (
          seqByTargetKeyRef.current.get(targetSeqKey) !== effectiveSeq ||
          seqByTargetKeyRef.current.get(targetSeqKey) !== nextSeq
        ) {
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
        if (seqByTargetKeyRef.current.get(targetSeqKey) === nextSeq) {
          setError(UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setSnapshot((prev) => mergeCounterUpdatedRow(prev, rollbackRow));
          }
        }
      } finally {
        const nextTeamFlight = Math.max(
          0,
          (inFlightByTeamRef.current.get(teamNumber) ?? 1) - 1,
        );
        if (nextTeamFlight === 0) {
          inFlightByTeamRef.current.delete(teamNumber);
        } else {
          inFlightByTeamRef.current.set(teamNumber, nextTeamFlight);
        }
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
      }
    },
    [
      organizer,
      params.max_units,
      previewOnly,
      refresh,
      snapshot.activity.id,
      snapshot.rows,
    ],
  );

  const handleSimpleCountChange = useCallback(
    async (teamNumber: number, nextCount: number) => {
      if (isTargeted) return;

      const clampedCount = Math.max(0, Math.min(params.max_units, nextCount));

      if (previewOnly) {
        setError(null);
        setSnapshot((prev) =>
          applyOptimisticSimpleCounterChange(prev, teamNumber, clampedCount),
        );
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const targetSeqKey = `${teamNumber}:simple`;
      const nextSeq = (seqByTargetKeyRef.current.get(targetSeqKey) ?? 0) + 1;
      seqByTargetKeyRef.current.set(targetSeqKey, nextSeq);
      inFlightByTeamRef.current.set(
        teamNumber,
        (inFlightByTeamRef.current.get(teamNumber) ?? 0) + 1,
      );
      inFlightCountRef.current += 1;

      const rollbackRow = lastServerRowByTeamRef.current.get(teamNumber);

      setError(null);
      setSnapshot((prev) =>
        applyOptimisticSimpleCounterChange(prev, teamNumber, clampedCount),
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
              targetTeam: null,
              count: clampedCount,
              seq: nextSeq,
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          updatedRow?: CounterTeamRow;
          seq?: number;
          error?: string;
        };

        const effectiveSeq = typeof data.seq === "number" ? data.seq : nextSeq;
        if (
          seqByTargetKeyRef.current.get(targetSeqKey) !== effectiveSeq ||
          seqByTargetKeyRef.current.get(targetSeqKey) !== nextSeq
        ) {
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
        if (seqByTargetKeyRef.current.get(targetSeqKey) === nextSeq) {
          setError(UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setSnapshot((prev) => mergeCounterUpdatedRow(prev, rollbackRow));
          }
        }
      } finally {
        const nextTeamFlight = Math.max(
          0,
          (inFlightByTeamRef.current.get(teamNumber) ?? 1) - 1,
        );
        if (nextTeamFlight === 0) {
          inFlightByTeamRef.current.delete(teamNumber);
        } else {
          inFlightByTeamRef.current.set(teamNumber, nextTeamFlight);
        }
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
      }
    },
    [
      isTargeted,
      organizer,
      params.max_units,
      previewOnly,
      refresh,
      snapshot.activity.id,
    ],
  );

  const rows: CounterDisplayRow[] = snapshot.rows;
  const teamsWithDigits = rows.filter((r) => r.totalDigits >= 1).length;
  const progressLabel = isTargeted
    ? `${teamsWithDigits}/${rows.length} teams with >= 1 digit`
    : `${teamsWithDigits}/${rows.length} teams scored`;

  const otherTeamsByRow = useMemo(() => {
    const map = new Map<number, SelectOption[]>();
    for (const row of rows) {
      const opts: SelectOption[] = [];
      if (row.legacyCount > 0) {
        opts.push({
          value: UNASSIGNED_TARGET_KEY,
          label: "Not specified",
        });
      }
      for (const team of snapshot.teams) {
        if (team.number === row.teamNumber) continue;
        opts.push({
          value: String(team.number),
          label: formatTeamLabel(team.number, team.name),
        });
      }
      map.set(row.teamNumber, opts);
    }
    return map;
  }, [rows, snapshot.teams]);

  function getSelectedTargetState(row: CounterDisplayRow) {
    const rawKey = selectedTargetByTeam[row.teamNumber] ?? "";
    // Clear stale "unassigned" selection once legacyCount has reached 0.
    const effectiveKey =
      rawKey === UNASSIGNED_TARGET_KEY && row.legacyCount <= 0 ? "" : rawKey;
    const isUnassigned = effectiveKey === UNASSIGNED_TARGET_KEY;
    const targetNum =
      effectiveKey && !isUnassigned ? Number(effectiveKey) : null;
    const currentValue = isUnassigned
      ? row.legacyCount
      : targetNum !== null
        ? (row.targets[targetNum] ?? 0)
        : 0;
    const maxForTarget = isUnassigned ? row.legacyCount : params.max_units;

    return { effectiveKey, currentValue, maxForTarget };
  }

  function renderTargetSelect(row: CounterDisplayRow) {
    const { effectiveKey } = getSelectedTargetState(row);
    const options = otherTeamsByRow.get(row.teamNumber) ?? [];

    return (
      <div className="min-w-[180px]">
        <Select
          label={`Target team for ${formatTeamLabel(row.teamNumber, row.teamName)}`}
          hideLabel
          compact
          placeholder="Select target team..."
          options={options}
          value={effectiveKey}
          disabled={!previewOnly && !organizer.trim()}
          onChange={(e) => handleSelectTarget(row.teamNumber, e.target.value)}
        />
      </div>
    );
  }

  function renderDigitsCounter(row: CounterDisplayRow) {
    const { effectiveKey, currentValue, maxForTarget } =
      getSelectedTargetState(row);

    return (
      <div className="min-w-[160px] max-w-[200px]">
        <Counter
          label={`Correct digits for ${formatTeamLabel(row.teamNumber, row.teamName)}`}
          hideLabel
          value={currentValue}
          min={0}
          max={maxForTarget}
          disabled={!effectiveKey || (!previewOnly && !organizer.trim())}
          onChange={(nextCount) =>
            void handleTargetCountChange(row.teamNumber, effectiveKey, nextCount)
          }
        />
      </div>
    );
  }

  function renderBreakdown(row: CounterDisplayRow) {
    const { effectiveKey } = getSelectedTargetState(row);

    if (row.perTarget.length === 0 && row.legacyCount === 0) {
      return (
        <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
          No digits recorded yet. Select a target team to enter correct digits.
        </p>
      );
    }

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {row.perTarget.map((entry) => {
            const targetKey = String(entry.targetTeam);
            const isSelected = effectiveKey === targetKey;
            const digitWord = entry.digits === 1 ? "digit" : "digits";
            const label = `→ ${formatTeamLabel(entry.targetTeam, entry.targetName)}: ${entry.digits} ${digitWord}`;
            return (
              <button
                key={targetKey}
                type="button"
                onClick={() => handleSelectTarget(row.teamNumber, targetKey)}
                aria-pressed={isSelected}
                className={`inline-flex min-h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1 text-[var(--text-xs)] font-bold tabular-nums transition-colors cursor-pointer ${
                  isSelected
                    ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)] text-[var(--color-brand-cyan)]"
                    : "border-[var(--color-border-dark)] bg-[var(--color-background)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                }`}
              >
                {label}
              </button>
            );
          })}

          {row.legacyCount > 0 ? (
            <button
              type="button"
              onClick={() =>
                handleSelectTarget(row.teamNumber, UNASSIGNED_TARGET_KEY)
              }
              aria-pressed={effectiveKey === UNASSIGNED_TARGET_KEY}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 py-1 text-[var(--text-xs)] font-bold tabular-nums transition-colors cursor-pointer ${
                effectiveKey === UNASSIGNED_TARGET_KEY
                  ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)] text-[var(--color-brand-cyan)]"
                  : "border-[var(--color-warning)]/45 bg-[var(--color-warning-tint)] text-[var(--color-warning)] hover:brightness-110"
              }`}
            >
              {`Not specified: ${row.legacyCount} ${row.legacyCount === 1 ? "digit" : "digits"}`}
            </button>
          ) : null}
        </div>

        <p className="text-[var(--text-xs)] font-bold tabular-nums text-[var(--color-text-muted)]">
          {formatCalculationText(row, params.points_per_unit, currencyShort)}
        </p>
      </div>
    );
  }

  function renderSimpleControl(row: CounterDisplayRow) {
    const count = row.simpleCount ?? row.totalDigits;
    const disabled = !previewOnly && !organizer.trim();

    if (isSimpleToggle) {
      return (
        <div className="min-w-[160px] max-w-[200px]">
          <Switch
            label={count > 0 ? "Done" : "Not done"}
            checked={count > 0}
            disabled={disabled}
            onChange={(checked) =>
              void handleSimpleCountChange(row.teamNumber, checked ? 1 : 0)
            }
          />
        </div>
      );
    }

    return (
      <div className="min-w-[160px] max-w-[200px]">
        <Counter
          label={`Successes for ${formatTeamLabel(row.teamNumber, row.teamName)}`}
          hideLabel
          value={count}
          min={0}
          max={params.max_units}
          disabled={disabled}
          onChange={(nextCount) =>
            void handleSimpleCountChange(row.teamNumber, nextCount)
          }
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
    ...(isTargeted
      ? [
          {
            key: "targetTeam",
            header: "Target team",
            cell: (row: CounterDisplayRow) => renderTargetSelect(row),
          },
          {
            key: "digits",
            header: "Correct digits",
            cell: (row: CounterDisplayRow) => renderDigitsCounter(row),
          },
        ]
      : [
          {
            key: "simple",
            header: isSimpleToggle ? "Status" : "Successes",
            cell: (row: CounterDisplayRow) => renderSimpleControl(row),
          },
        ]),
    {
      key: "points",
      header: "Points",
      align: "right",
      cell: (row) => (
        <ActivityPointsCell
          points={row.points}
          computedPoints={row.computedPoints}
          currencyShort={currencyShort}
          ceilingCapped={row.ceilingCapped}
          ceilingReached={row.ceilingReached}
          earnedCeiling={snapshot.earnedCeiling}
          prefixPlus
        />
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
        recordedCount={teamsWithDigits}
        totalTeams={rows.length}
        progressLabel={progressLabel}
        description={formatCappedCounterScale(params, currencyShort)}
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
        <div className="space-y-1">
          <p>{UI_TEXT.tech.activities.liveInfoNote}</p>
          {ceilingNote ? <p>{ceilingNote}</p> : null}
        </div>
      </Alert>

      {!previewOnly && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <div className="hidden md:block">
          <TeamActivityTable<CounterDisplayRow>
            rows={rows}
            columns={columns}
            expandedKeys={isTargeted ? expandedKeys : undefined}
            onToggleExpand={isTargeted ? handleToggleExpand : undefined}
            renderExpandedRow={
              isTargeted ? (row) => renderBreakdown(row) : undefined
            }
            caption={
              isTargeted
                ? `${snapshot.activity.name} targeted correct digits, points, and team total HP`
                : `${snapshot.activity.name} scoring, points, and team total HP`
            }
          />
        </div>

        {/* Mobile stacked layout */}
        <div className="space-y-3 md:hidden">
          {rows.map((row) => (
            <div
              key={row.teamNumber}
              className="space-y-3 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[var(--color-text-primary)]">
                  {formatTeamLabel(row.teamNumber, row.teamName)}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <ActivityPointsCell
                    points={row.points}
                    computedPoints={row.computedPoints}
                    currencyShort={currencyShort}
                    ceilingCapped={row.ceilingCapped}
                    ceilingReached={row.ceilingReached}
                    earnedCeiling={snapshot.earnedCeiling}
                    prefixPlus
                  />
                  <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                    {`${row.totalHp} ${currencyShort}`}
                  </span>
                </div>
              </div>

              {isTargeted ? (
                <>
                  <div className="flex flex-col gap-3">
                    {renderTargetSelect(row)}
                    {renderDigitsCounter(row)}
                  </div>

                  <div className="border-t border-[var(--color-border-dark)] pt-2.5">
                    {renderBreakdown(row)}
                  </div>
                </>
              ) : (
                <div>{renderSimpleControl(row)}</div>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
