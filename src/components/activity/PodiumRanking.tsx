"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Trophy,
  UserX,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Select,
  Switch,
  type SelectOption,
  type TableColumn,
} from "@/components/ui";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import {
  applyOptimisticRankingAction,
} from "@/lib/activities/optimistic";
import {
  formatOrdinalPlace,
  formatPlaceLabel,
  formatRankingStatusLabel,
  getEffectiveTeamStatus,
  isTeamParticipating,
  type ActivityTeamStateRecord,
  type EffectiveTeamStatus,
  type RankingDraftAction,
} from "@/lib/activities/rankingState";
import {
  apiFetch,
  markLocalMutation,
  shouldSkipRealtimeEcho,
} from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import {
  computeRankingBatch,
  validateRankingCompletion,
  type RankingParams,
  type RuleType,
} from "@/lib/rules";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { ActivityHeader } from "./ActivityHeader";
import {
  ConfirmationScreen,
  type ConfirmationEntry,
} from "./ConfirmationScreen";
import { TeamActivityTable, type TeamActivityRowBase } from "./TeamActivityTable";

export interface RankingActivityTeam {
  number: number;
  name: string;
}

export interface RankingActivityMovement {
  team_number: number;
  points: number;
  entered_by?: string;
}

export interface PodiumRankingActivity {
  id: string;
  name: string;
  rule_type: RuleType;
  params: RankingParams;
  min_points: number;
  max_points: number;
  status: "open" | "finished";
}

export interface PodiumRankingProps {
  activity: PodiumRankingActivity;
  teams: RankingActivityTeam[];
  initialStates: ActivityTeamStateRecord[];
  initialMovements?: RankingActivityMovement[];
  currencyShort: string;
  previewOnly?: boolean;
}

interface RankingTableRow extends TeamActivityRowBase {
  effectiveStatus: EffectiveTeamStatus;
  statusLabel: string;
  participating: boolean;
  place: number | null;
  points: number;
}

interface ActivityRefreshResponse {
  activity?: {
    id: string;
    name: string;
    rule_type: RuleType;
    params: RankingParams;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
  };
  teams?: RankingActivityTeam[];
  teamStates?: ActivityTeamStateRecord[];
  activeMovements?: RankingActivityMovement[];
}

export function PodiumRanking({
  activity: initialActivity,
  teams: initialTeams,
  initialStates,
  initialMovements = [],
  currencyShort,
  previewOnly = false,
}: PodiumRankingProps) {
  const { organizer } = useOrganizer();
  const [activity, setActivity] = useState(initialActivity);
  const [teams, setTeams] = useState(initialTeams);
  const [states, setStates] = useState(initialStates);
  const [movements, setMovements] = useState(initialMovements);
  const [pendingActionKeys, setPendingActionKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submittingFinish, setSubmittingFinish] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const lastServerStatesRef = useRef<ActivityTeamStateRecord[]>(initialStates);
  const mutationSeqRef = useRef(0);
  const inFlightCountRef = useRef(0);

  const effectiveOrganizer = previewOnly ? organizer || "Organizer Preview" : organizer;
  const isFinished = activity.status === "finished";
  const params = activity.params;
  const isPresentByDefault = params.participation_default === "present";

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch(`/api/tech/activities/${activity.id}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as ActivityRefreshResponse;
      if (data.activity) {
        setActivity(data.activity);
      }
      if (data.teams) {
        setTeams(data.teams);
      }
      if (data.teamStates) {
        lastServerStatesRef.current = data.teamStates;
        if (inFlightCountRef.current === 0) {
          setStates(data.teamStates);
        }
      }
      if (data.activeMovements) {
        setMovements(data.activeMovements);
      }
    } catch {
      // Transient background refresh failure is non-fatal
    }
  }, [activity.id, previewOnly]);

  useEffect(() => {
    if (previewOnly) return;
    const scope = `activity:${activity.id}`;
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "activity_state_updated" }, (msg) => {
        const payload = msg.payload as { activityId?: string } | undefined;
        if (!payload?.activityId || payload.activityId === activity.id) {
          if (shouldSkipRealtimeEcho(scope)) return;
          void refresh();
        }
      })
      .on("broadcast", { event: "ranking_updated" }, (msg) => {
        const payload = msg.payload as { activityId?: string } | undefined;
        if (!payload?.activityId || payload.activityId === activity.id) {
          if (shouldSkipRealtimeEcho(scope)) return;
          void refresh();
        }
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [activity.id, previewOnly, refresh]);

  const { rows, participatingCount, placeHolderMap, completion } = useMemo(() => {
    const stateMap = new Map(states.map((s) => [s.team_number, s]));
    const movementMap = new Map(movements.map((m) => [m.team_number, m]));

    const batchInputs = teams.map((team) => {
      const st = stateMap.get(team.number);
      const participating = isTeamParticipating(
        st?.status,
        params.participation_default,
      );
      return {
        teamNumber: team.number,
        participating,
        place: participating ? (st?.place ?? null) : null,
      };
    });

    const computedBatch = computeRankingBatch(params, batchInputs);
    const computedMap = new Map(computedBatch.map((b) => [b.teamNumber, b]));
    const validation = validateRankingCompletion(params, batchInputs);

    const holderByPlace = new Map<number, number>();
    const tableRows: RankingTableRow[] = teams.map((team) => {
      const st = stateMap.get(team.number);
      const effectiveStatus = getEffectiveTeamStatus(
        st?.status,
        params.participation_default,
      );
      const statusLabel = formatRankingStatusLabel(
        st?.status,
        params.participation_default,
      );
      const participating = isTeamParticipating(
        st?.status,
        params.participation_default,
      );
      const place = participating ? (st?.place ?? null) : null;
      if (place !== null) {
        holderByPlace.set(place, team.number);
      }

      const activeMove = movementMap.get(team.number);
      const computed = computedMap.get(team.number);
      const points = isFinished
        ? (activeMove?.points ?? (participating ? (computed?.points ?? 0) : params.absence_points))
        : (computed?.points ?? 0);

      return {
        teamNumber: team.number,
        teamName: team.name,
        effectiveStatus,
        statusLabel,
        participating,
        place,
        points,
      };
    });

    return {
      rows: tableRows,
      participatingCount: tableRows.filter((r) => r.participating).length,
      placeHolderMap: holderByPlace,
      completion: validation,
    };
  }, [isFinished, movements, params, states, teams]);

  const sendDraftAction = useCallback(
    async (action: RankingDraftAction) => {
      if (isFinished) return;

      if (previewOnly) {
        setError(null);
        setStates((prev) =>
          applyOptimisticRankingAction(
            prev,
            params.participation_default,
            action,
          ),
        );
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const actionKey =
        action.type === "set_status"
          ? `${action.teamNumber}:${action.status}`
          : action.type === "set_team_place"
            ? `place:${action.teamNumber}`
            : `slot:${action.place}`;
      const seq = ++mutationSeqRef.current;
      inFlightCountRef.current += 1;

      setError(null);
      setPendingActionKeys((prev) => {
        const next = new Set(prev);
        next.add(actionKey);
        return next;
      });
      setStates((prev) =>
        applyOptimisticRankingAction(prev, params.participation_default, action),
      );

      const scope = `activity:${activity.id}`;
      markLocalMutation(scope);

      try {
        const res = await apiFetch(
          `/api/tech/activities/${activity.id}/ranking-state`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ organizer, action }),
          },
        );
        const data = (await res.json()) as {
          states?: ActivityTeamStateRecord[];
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? UI_TEXT.common.unexpectedError);
          if (seq === mutationSeqRef.current) {
            setStates(lastServerStatesRef.current);
          } else {
            void refresh();
          }
          return;
        }
        if (data.states) {
          lastServerStatesRef.current = data.states;
          if (seq === mutationSeqRef.current) {
            setStates(data.states);
          }
          markLocalMutation(scope);
        }
      } catch {
        setError(UI_TEXT.common.unexpectedError);
        if (seq === mutationSeqRef.current) {
          setStates(lastServerStatesRef.current);
        } else {
          void refresh();
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        setPendingActionKeys((prev) => {
          const next = new Set(prev);
          next.delete(actionKey);
          return next;
        });
      }
    },
    [activity.id, isFinished, organizer, params.participation_default, previewOnly, refresh],
  );

  const handleConfirmFinish = useCallback(async () => {
    if (previewOnly) {
      setFinishError(null);
      setMovements(
        rows
          .filter((r) => r.points !== 0)
          .map((r) => ({
            team_number: r.teamNumber,
            points: r.points,
            entered_by: effectiveOrganizer,
          })),
      );
      setActivity((prev) => ({ ...prev, status: "finished" }));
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
      markLocalMutation(`activity:${activity.id}`);
      const res = await apiFetch(
        `/api/tech/activities/${activity.id}/finish-ranking`,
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
  }, [activity.id, effectiveOrganizer, organizer, previewOnly, refresh, rows]);

  const progressLabel = isPresentByDefault
    ? `${participatingCount}/${teams.length} teams present`
    : `${participatingCount}/${teams.length} teams pitched`;

  const confirmationEntries: ConfirmationEntry[] = rows.map((row) => ({
    teamNumber: row.teamNumber,
    teamName: row.teamName,
    statusLabel: row.statusLabel,
    placeLabel: formatPlaceLabel(row.place, "—"),
    resultSummary: row.place
      ? `${row.statusLabel} (${formatOrdinalPlace(row.place)})`
      : row.statusLabel,
    points: row.points,
  }));

  if (confirming) {
    return (
      <div className="space-y-5">
        <ActivityHeader
          name={activity.name}
          ruleType={activity.rule_type}
          params={activity.params}
          minPoints={activity.min_points}
          maxPoints={activity.max_points}
          currencyShort={currencyShort}
          status={activity.status}
          recordedCount={participatingCount}
          totalTeams={teams.length}
          progressLabel={progressLabel}
        />
        <ConfirmationScreen
          title={`Confirm ${activity.name}`}
          description="Review final statuses, podium places, and HP before finishing this activity."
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

  const columns: TableColumn<RankingTableRow>[] = isPresentByDefault
    ? [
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
          key: "present",
          header: "Present",
          cell: (row) =>
            isFinished ? (
              <Badge variant={row.participating ? "open" : "closed"}>
                {row.statusLabel}
              </Badge>
            ) : (
              <div className="min-w-[160px] max-w-[200px]">
                <Switch
                  label={row.participating ? "Present" : "Absent"}
                  checked={row.participating}
                  disabled={
                    pendingActionKeys.has(`${row.teamNumber}:present`) ||
                    pendingActionKeys.has(`${row.teamNumber}:absent`) ||
                    (!previewOnly && !organizer.trim())
                  }
                  onChange={(checked) =>
                    void sendDraftAction({
                      type: "set_status",
                      teamNumber: row.teamNumber,
                      status: checked ? "present" : "absent",
                    })
                  }
                />
              </div>
            ),
        },
        {
          key: "place",
          header: "Place",
          cell: (row) =>
            row.place !== null ? (
              <Badge variant="cyan">{formatOrdinalPlace(row.place)}</Badge>
            ) : (
              <span className="text-[var(--color-text-muted)]">—</span>
            ),
        },
        {
          key: "points",
          header: "Points",
          align: "right",
          cell: (row) => (
            <Badge
              variant={row.points > 0 ? "open" : "muted"}
              className="tabular-nums"
            >
              {`${row.points > 0 ? "+" : ""}${row.points} ${currencyShort}`}
            </Badge>
          ),
        },
      ]
    : [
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
          key: "status",
          header: "Status",
          cell: (row) => (
            <Badge
              variant={
                row.effectiveStatus === "pitched"
                  ? "open"
                  : row.effectiveStatus === "absent"
                    ? "closed"
                    : "muted"
              }
            >
              {row.statusLabel}
            </Badge>
          ),
        },
        ...(!isFinished
          ? [
              {
                key: "action",
                header: "Action",
                cell: (row: RankingTableRow) => {
                  const rowPending =
                    pendingActionKeys.has(`${row.teamNumber}:upcoming`) ||
                    pendingActionKeys.has(`${row.teamNumber}:pitched`) ||
                    pendingActionKeys.has(`${row.teamNumber}:absent`);
                  const disabled = rowPending || (!previewOnly && !organizer.trim());
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      {row.effectiveStatus === "pitched" ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          loading={
                            pendingActionKeys.has(`${row.teamNumber}:upcoming`)
                          }
                          disabled={disabled}
                          onClick={() =>
                            void sendDraftAction({
                              type: "set_status",
                              teamNumber: row.teamNumber,
                              status: "upcoming",
                            })
                          }
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Undo</span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          loading={
                            pendingActionKeys.has(`${row.teamNumber}:pitched`)
                          }
                          disabled={disabled}
                          onClick={() =>
                            void sendDraftAction({
                              type: "set_status",
                              teamNumber: row.teamNumber,
                              status: "pitched",
                            })
                          }
                        >
                          <CheckCircle2
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>Pitched</span>
                        </Button>
                      )}

                      {row.effectiveStatus !== "absent" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={
                            pendingActionKeys.has(`${row.teamNumber}:absent`)
                          }
                          disabled={disabled}
                          onClick={() =>
                            void sendDraftAction({
                              type: "set_status",
                              teamNumber: row.teamNumber,
                              status: "absent",
                            })
                          }
                        >
                          <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Absent</span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          loading={
                            pendingActionKeys.has(`${row.teamNumber}:upcoming`)
                          }
                          disabled={disabled}
                          onClick={() =>
                            void sendDraftAction({
                              type: "set_status",
                              teamNumber: row.teamNumber,
                              status: "upcoming",
                            })
                          }
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Upcoming</span>
                        </Button>
                      )}
                    </div>
                  );
                },
              },
            ]
          : []),
        {
          key: "place",
          header: "Place",
          cell: (row) => {
            if (isFinished) {
              return row.place !== null ? (
                <Badge variant="cyan">{formatOrdinalPlace(row.place)}</Badge>
              ) : (
                <span className="text-[var(--color-text-muted)]">—</span>
              );
            }

            const options: SelectOption[] = [
              { value: "", label: "None" },
              ...params.podium_points.map((pts, index) => {
                const placeNum = index + 1;
                const holder = placeHolderMap.get(placeNum);
                const takenByOther =
                  holder !== undefined && holder !== row.teamNumber;
                return {
                  value: String(placeNum),
                  label: `${formatOrdinalPlace(placeNum)} (+${pts} ${currencyShort})`,
                  disabled: takenByOther,
                };
              }),
            ];

            return (
              <div className="min-w-[165px]">
                <Select
                  label={`Place for ${formatTeamLabel(row.teamNumber, row.teamName)}`}
                  hideLabel
                  compact
                  placeholder="None"
                  options={options}
                  value={row.place !== null ? String(row.place) : ""}
                  disabled={
                    pendingActionKeys.has(`place:${row.teamNumber}`) ||
                    !row.participating ||
                    (!previewOnly && !organizer.trim())
                  }
                  onChange={(e) => {
                    const nextPlace = e.target.value ? Number(e.target.value) : null;
                    void sendDraftAction({
                      type: "set_team_place",
                      teamNumber: row.teamNumber,
                      place: nextPlace,
                    });
                  }}
                />
              </div>
            );
          },
        },
        {
          key: "points",
          header: "Points",
          align: "right",
          cell: (row) => (
            <Badge
              variant={row.points > 0 ? "open" : "muted"}
              className="tabular-nums"
            >
              {`${row.points > 0 ? "+" : ""}${row.points} ${currencyShort}`}
            </Badge>
          ),
        },
      ];

  const participatingRows = rows.filter((r) => r.participating);
  const missingPlacesText = completion.missingPlaces
    .map((p) => formatOrdinalPlace(p))
    .join(", ");

  return (
    <div className="space-y-5">
      <ActivityHeader
        name={activity.name}
        ruleType={activity.rule_type}
        params={activity.params}
        minPoints={activity.min_points}
        maxPoints={activity.max_points}
        currencyShort={currencyShort}
        status={activity.status}
        recordedCount={participatingCount}
        totalTeams={teams.length}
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

      {isPresentByDefault ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <Trophy
                className="h-5 w-5 text-[var(--color-brand-cyan)]"
                aria-hidden="true"
              />
              <CardTitle>Podium</CardTitle>
            </div>
            <CardDescription>
              Select winning teams among present participants. Teams already on
              another podium step are disabled.
            </CardDescription>
          </CardHeader>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {params.podium_points.map((pts, idx) => {
              const slotPlace = idx + 1;
              const currentHolder = placeHolderMap.get(slotPlace);
              const slotOptions: SelectOption[] = [
                { value: "", label: "None" },
                ...participatingRows.map((row) => ({
                  value: String(row.teamNumber),
                  label: formatTeamLabel(row.teamNumber, row.teamName),
                  disabled: row.place !== null && row.place !== slotPlace,
                })),
              ];

              return (
                <Select
                  key={slotPlace}
                  label={`${formatOrdinalPlace(slotPlace)} place (+${pts} ${currencyShort})`}
                  placeholder="Select team"
                  options={slotOptions}
                  value={currentHolder !== undefined ? String(currentHolder) : ""}
                  disabled={
                    isFinished ||
                    pendingActionKeys.has(`slot:${slotPlace}`) ||
                    participatingRows.length === 0 ||
                    (!previewOnly && !organizer.trim())
                  }
                  onChange={(e) => {
                    const nextTeam = e.target.value ? Number(e.target.value) : null;
                    void sendDraftAction({
                      type: "set_podium_slot",
                      place: slotPlace,
                      teamNumber: nextTeam,
                    });
                  }}
                />
              );
            })}
          </div>
        </Card>
      ) : null}

      <Card>
        <TeamActivityTable
          readOnly={isFinished}
          rows={rows}
          columns={columns}
          caption={`${activity.name} team participation and scores`}
        />
      </Card>

      {!isFinished ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                Finish and publish scores
              </p>
              <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                {completion.ready
                  ? completion.requiredPlaces > 0
                    ? `All ${completion.requiredPlaces} podium places assigned. Other participating teams receive +${params.participation_points} ${currencyShort}.`
                    : `No participating teams recorded. Finishing records ${params.absence_points} ${currencyShort} for all teams.`
                  : `Assign ${missingPlacesText} before finishing (${completion.requiredPlaces - completion.missingPlaces.length}/${completion.requiredPlaces} podium places filled).`}
              </p>
            </div>

            <Button
              type="button"
              variant="primary"
              size="lg"
              disabled={
                pendingActionKeys.size > 0 ||
                !completion.ready ||
                (!previewOnly && !organizer.trim())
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
      ) : null}
    </div>
  );
}
