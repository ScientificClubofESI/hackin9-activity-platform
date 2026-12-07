"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, EyeOff, MessageSquare } from "lucide-react";
import {
  useEvaluationWindow,
  type CurrentEvaluationResponse,
} from "@/components/evaluation/shared";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  LiveConnectionBadge,
  Select,
} from "@/components/ui";
import {
  buildEvaluationsCsv,
  buildEvaluationsJson,
  type ExportableEvaluationRow,
} from "@/lib/evaluations/exportFormatters";
import type { TechEvaluationsByTeam } from "@/lib/evaluations/service";
import { apiFetch } from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import { EvaluationsNav } from "./EvaluationsNav";

export interface CurrentTeamButtonProps {
  currentTeam: { number: number; name: string } | null;
  active: boolean;
  onClick?: () => void;
  className?: string;
}

/**
 * Toggle button to follow the currently presenting team on Received Evaluations.
 * Matches the static accent dot used in the Evaluations nav hint and pairs cleanly
 * beside Select at min-h-11.
 */
export function CurrentTeamButton({
  currentTeam,
  active,
  onClick,
  className = "",
}: CurrentTeamButtonProps) {
  const isDisabled = !currentTeam && !active;

  return (
    <Button
      type="button"
      variant={active ? "primary" : "secondary"}
      size="md"
      aria-pressed={active}
      disabled={isDisabled}
      onClick={onClick}
      className={className}
    >
      {currentTeam ? (
        <span
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${
            active
              ? "bg-[var(--color-text-dark)]"
              : "bg-[var(--color-brand-cyan)]"
          }`}
        />
      ) : null}
      <span>
        {currentTeam
          ? `Current team · ${formatTeamLabel(currentTeam.number, currentTeam.name)}`
          : "Current team"}
      </span>
    </Button>
  );
}

export interface LiveEvaluationsViewProps {
  eventName: string;
  initialScale: { min: number; max: number };
  initialTeams: TechEvaluationsByTeam[];
  initialExportRows: ExportableEvaluationRow[];
  previewOnly?: boolean;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function collectItemIds(teams: TechEvaluationsByTeam[]): Set<string> {
  const ids = new Set<string>();
  for (const t of teams) {
    for (const item of t.items) {
      ids.add(item.id);
    }
  }
  return ids;
}

export function LiveEvaluationsView({
  eventName,
  initialScale,
  initialTeams,
  initialExportRows,
  previewOnly = false,
}: LiveEvaluationsViewProps) {
  const [scale, setScale] = useState(initialScale);
  const [teams, setTeams] = useState<TechEvaluationsByTeam[]>(initialTeams);
  const [exportRows, setExportRows] =
    useState<ExportableEvaluationRow[]>(initialExportRows);
  const [teamFilter, setTeamFilter] = useState<string>("all");
  const [prevFilter, setPrevFilter] = useState<string>("all");
  const [followCurrent, setFollowCurrent] = useState(false);
  const [followedTeamNumber, setFollowedTeamNumber] = useState<number | null>(
    null,
  );
  const [recentItemIds, setRecentItemIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const followCurrentRef = useRef(followCurrent);
  const followedTeamNumberRef = useRef(followedTeamNumber);
  const knownIdsRef = useRef<Set<string> | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    followCurrentRef.current = followCurrent;
  }, [followCurrent]);

  useEffect(() => {
    followedTeamNumberRef.current = followedTeamNumber;
  }, [followedTeamNumber]);

  useEffect(() => {
    if (knownIdsRef.current === null) {
      knownIdsRef.current = collectItemIds(initialTeams);
    }
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, [initialTeams]);

  const markNewItems = useCallback((incomingTeams: TechEvaluationsByTeam[]) => {
    const known = knownIdsRef.current ?? new Set<string>();
    const newlyArrived = new Set<string>();
    for (const t of incomingTeams) {
      for (const item of t.items) {
        if (!known.has(item.id)) {
          newlyArrived.add(item.id);
        }
        known.add(item.id);
      }
    }
    knownIdsRef.current = known;

    if (newlyArrived.size > 0) {
      setRecentItemIds(newlyArrived);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = setTimeout(() => {
        setRecentItemIds(new Set());
      }, 1500);
    }
  }, []);

  const fetchAllTeams = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch("/api/tech/evaluations", { cache: "no-store" });
      if (!res.ok) return;
      const payload = (await res.json()) as {
        scale: { min: number; max: number };
        teams: TechEvaluationsByTeam[];
        exportRows: ExportableEvaluationRow[];
      };
      markNewItems(payload.teams);
      setScale(payload.scale);
      setTeams(payload.teams);
      setExportRows(payload.exportRows);
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    }
  }, [markNewItems, previewOnly]);

  const fetchSingleTeam = useCallback(
    async (teamNumber: number) => {
      if (previewOnly) return;
      try {
        const res = await fetch(`/api/tech/evaluations?team=${teamNumber}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const payload = (await res.json()) as {
          scale: { min: number; max: number };
          teams: TechEvaluationsByTeam[];
          exportRows: ExportableEvaluationRow[];
        };
        const updatedTeam = payload.teams[0];
        if (!updatedTeam) return;

        markNewItems([updatedTeam]);
        setScale(payload.scale);
        setTeams((prev) => {
          const exists = prev.some((t) => t.teamNumber === updatedTeam.teamNumber);
          return exists
            ? prev.map((t) =>
                t.teamNumber === updatedTeam.teamNumber ? updatedTeam : t,
              )
            : [...prev, updatedTeam];
        });
        setExportRows((prev) => [
          ...prev.filter((r) => r.teamNumber !== updatedTeam.teamNumber),
          ...payload.exportRows,
        ]);
        setError(null);
      } catch {
        setError(UI_TEXT.common.unexpectedError);
      }
    },
    [markNewItems, previewOnly],
  );

  const refreshActiveScope = useCallback(async () => {
    if (followCurrentRef.current && followedTeamNumberRef.current !== null) {
      await fetchSingleTeam(followedTeamNumberRef.current);
      return;
    }
    await fetchAllTeams();
  }, [fetchAllTeams, fetchSingleTeam]);

  const initialWindowState = useMemo<CurrentEvaluationResponse>(() => {
    const cur = initialTeams.find((t) => t.status === "current");
    return cur
      ? {
          state: "open",
          team: { number: cur.teamNumber, name: cur.teamName },
        }
      : { state: "closed" };
  }, [initialTeams]);

  const handleWindowData = useCallback(
    (next: CurrentEvaluationResponse) => {
      if (!followCurrentRef.current) return;

      if (next.state === "open") {
        if (next.team.number !== followedTeamNumberRef.current) {
          followedTeamNumberRef.current = next.team.number;
          setFollowedTeamNumber(next.team.number);
          void fetchSingleTeam(next.team.number);
        }
      } else if (followedTeamNumberRef.current !== null) {
        // Presentation finished: keep showing the last followed team and refresh its Finished badge.
        void fetchSingleTeam(followedTeamNumberRef.current);
      }
    },
    [fetchSingleTeam],
  );

  // Single shared source of truth for which team is currently presenting (no second poll timer).
  const { current: evalWindow, connectionState } = useEvaluationWindow({
    enabled: true,
    initialState: initialWindowState,
    previewMode: previewOnly,
    onWindowData: handleWindowData,
  });

  // Subscribe to evaluation_received and ranking_updated so team names stay synced too.
  useRealtimeChannel({
    enabled: !previewOnly,
    events: ["evaluation_received", "evaluation_window_updated", "ranking_updated"],
    onEvent: () => {
      void refreshActiveScope();
    },
    onSync: () => {
      void refreshActiveScope();
    },
  });

  const liveCurrentTeam = evalWindow.state === "open" ? evalWindow.team : null;

  async function toggleHidden(id: string, nextHidden: boolean) {
    if (previewOnly) {
      setTeams((prev) =>
        prev.map((team) => ({
          ...team,
          items: team.items.map((item) =>
            item.id === id ? { ...item, hidden: nextHidden } : item,
          ),
        })),
      );
      return;
    }

    setError(null);
    setTogglingId(id);
    try {
      const res = await apiFetch("/api/tech/evaluations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, hidden: nextHidden }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      await refreshActiveScope();
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setTogglingId(null);
    }
  }

  function handleCurrentTeamClick() {
    if (followCurrent) {
      followCurrentRef.current = false;
      followedTeamNumberRef.current = null;
      setFollowCurrent(false);
      setFollowedTeamNumber(null);
      setTeamFilter(prevFilter);
      void fetchAllTeams();
      return;
    }

    if (!liveCurrentTeam) return;
    setPrevFilter(teamFilter);
    followCurrentRef.current = true;
    followedTeamNumberRef.current = liveCurrentTeam.number;
    setFollowCurrent(true);
    setFollowedTeamNumber(liveCurrentTeam.number);
    void fetchSingleTeam(liveCurrentTeam.number);
  }

  function handleSelectChange(nextValue: string) {
    if (nextValue === "follow_current") return;
    const wasFollowing = followCurrentRef.current;
    followCurrentRef.current = false;
    followedTeamNumberRef.current = null;
    setFollowCurrent(false);
    setFollowedTeamNumber(null);
    setTeamFilter(nextValue);
    if (wasFollowing) {
      void fetchAllTeams();
    }
  }

  const totalCountAllTeams = teams.reduce(
    (sum, t) => sum + t.stats.totalCount,
    0,
  );
  const followedTeamObj =
    followedTeamNumber !== null
      ? teams.find((t) => t.teamNumber === followedTeamNumber) ?? null
      : null;

  const visibleTeams = followCurrent
    ? followedTeamNumber !== null
      ? teams.filter((t) => t.teamNumber === followedTeamNumber)
      : []
    : teamFilter === "all"
      ? teams
      : teams.filter((t) => String(t.teamNumber) === teamFilter);

  const safeSlug = eventName.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  const selectOptions = [
    ...(followCurrent
      ? [
          {
            value: "follow_current",
            label: followedTeamObj
              ? `Current team · ${formatTeamLabel(
                  followedTeamObj.teamNumber,
                  followedTeamObj.teamName,
                )}`
              : "Current team",
            disabled: true,
          },
        ]
      : []),
    { value: "all", label: "All teams" },
    ...teams.map((t) => ({
      value: String(t.teamNumber),
      label: `${formatTeamLabel(t.teamNumber, t.teamName)} (${t.stats.totalCount})`,
    })),
  ];

  return (
    <div className="space-y-5">
      {!previewOnly ? <EvaluationsNav /> : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Received Evaluations (Live)</CardTitle>
              <LiveConnectionBadge state={connectionState} />
              <Badge variant="cyan" className="tabular-nums">
                {`${totalCountAllTeams} total`}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadTextFile(
                    `${safeSlug}-evaluations.csv`,
                    buildEvaluationsCsv(exportRows),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadTextFile(
                    `${safeSlug}-evaluations.json`,
                    buildEvaluationsJson(exportRows),
                    "application/json;charset=utf-8",
                  )
                }
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export JSON</span>
              </Button>
            </div>
          </div>
          <CardDescription>
            Order inside each team is randomly shuffled server-side with no
            timestamps. Hiding masks only justification text; scores always count
            toward team statistics.
          </CardDescription>
        </CardHeader>

        <div className="space-y-[var(--space-2)]">
          <div className="flex flex-wrap items-end gap-[var(--space-3)]">
            <div className="w-full sm:w-72">
              <Select
                label="Filter team"
                value={followCurrent ? "follow_current" : teamFilter}
                onChange={(e) => handleSelectChange(e.target.value)}
                options={selectOptions}
              />
            </div>

            <CurrentTeamButton
              currentTeam={liveCurrentTeam}
              active={followCurrent}
              onClick={handleCurrentTeamClick}
            />
          </div>

          {!liveCurrentTeam && !followCurrent ? (
            <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
              No presentation in progress
            </p>
          ) : null}
        </div>
      </Card>

      {error ? <Alert variant="error">{error}</Alert> : null}

      {visibleTeams.map((team) => (
        <Card key={team.teamNumber}>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle dir="auto">
                  {formatTeamLabel(team.teamNumber, team.teamName)}
                </CardTitle>
                <Badge
                  variant={
                    team.status === "current"
                      ? "cyan"
                      : team.status === "finished"
                        ? "open"
                        : "muted"
                  }
                >
                  {team.status === "current"
                    ? "Current"
                    : team.status === "finished"
                      ? "Finished"
                      : "Upcoming"}
                </Badge>
                <Badge variant="muted" className="tabular-nums">
                  {team.slotLabel}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="cyan" className="tabular-nums">
                  {`${team.stats.totalCount} evaluation(s)`}
                </Badge>
                <Badge variant="open" className="tabular-nums">
                  {team.stats.averageScore !== null
                    ? `Avg: ${team.stats.averageScore}/${scale.max}`
                    : "Avg: —"}
                </Badge>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
              {team.stats.distribution.map((bucket) => (
                <Badge
                  key={bucket.score}
                  variant="muted"
                  className="tabular-nums"
                >
                  {`${bucket.score}★: ${bucket.count}`}
                </Badge>
              ))}
            </div>
          </CardHeader>

          {team.items.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-6 w-6" aria-hidden="true" />}
              title="No evaluations received yet"
            />
          ) : (
            <ul className="divide-y divide-[var(--color-border-dark)]">
              {team.items.map((item) => {
                const isNew = recentItemIds.has(item.id);
                return (
                  <li
                    key={item.id}
                    className={`space-y-2 py-3 transition-colors ${
                      item.hidden ? "opacity-60" : ""
                    } ${
                      isNew
                        ? "rounded-[var(--radius-sm)] bg-[var(--color-cyan-tint)] px-[var(--space-2)]"
                        : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="cyan" className="tabular-nums">
                          {`Score: ${item.score}/${scale.max}`}
                        </Badge>
                        {item.hidden ? <Badge variant="muted">Hidden</Badge> : null}
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        loading={togglingId === item.id}
                        onClick={() => void toggleHidden(item.id, !item.hidden)}
                      >
                        {item.hidden ? (
                          <>
                            <Eye className="h-4 w-4" aria-hidden="true" />
                            <span>Unhide</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                            <span>Hide</span>
                          </>
                        )}
                      </Button>
                    </div>

                    <p
                      dir="auto"
                      className={`max-w-[var(--layout-prose-max)] rounded-[var(--radius-sm)] bg-[var(--color-surface-control)] p-3 text-[var(--text-sm)] ${
                        item.hidden
                          ? "italic text-[var(--color-text-muted)]"
                          : "text-[var(--color-text-primary)]"
                      }`}
                    >
                      {item.justification}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
