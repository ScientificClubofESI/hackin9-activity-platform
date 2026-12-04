"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Trophy,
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
  Select,
  Switch,
  type SelectOption,
  type TableColumn,
} from "@/components/ui";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import {
  applyOptimisticPitchChange,
  applyOptimisticRankingAction,
  mergePitchServerRow,
  type PitchLiveSnapshot,
} from "@/lib/activities/optimistic";
import {
  formatOrdinalPlace,
  formatPlaceLabel,
  formatRankingStatusLabel,
  getEffectiveTeamStatus,
  isTeamParticipating,
  type ActivityTeamStateRecord,
  type EffectiveTeamStatus,
  type PitchTeamRow,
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
  computeRanking,
  computeRankingBatch,
  validateRankingCompletion,
  type RankingParams,
  type RuleType,
} from "@/lib/rules";
import { formatPitchRankingScale } from "@/lib/rules/format";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import { ActivityHeader } from "./ActivityHeader";
import {
  ActivityPointsCell,
  formatActivityCeilingNote,
} from "./ActivityPointsCell";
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
  result?: Record<string, unknown>;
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

export interface RankingTeamTotal {
  team_number: number;
  total: number;
}

export interface PodiumRankingProps {
  activity: PodiumRankingActivity;
  teams: RankingActivityTeam[];
  initialStates: ActivityTeamStateRecord[];
  initialMovements?: RankingActivityMovement[];
  initialTotals?: RankingTeamTotal[];
  earnedCeiling?: number | null;
  currencyShort: string;
  previewOnly?: boolean;
}

interface RankingTableRow extends TeamActivityRowBase {
  effectiveStatus: EffectiveTeamStatus;
  statusLabel: string;
  participating: boolean;
  place: number | null;
  points: number;
  computedPoints: number;
  ceilingCapped: boolean;
  ceilingReached: boolean;
  totalHp: number;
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
  earnedCeiling?: number | null;
  teams?: RankingActivityTeam[];
  teamStates?: ActivityTeamStateRecord[];
  activeMovements?: RankingActivityMovement[];
  teamTotals?: RankingTeamTotal[];
}

function buildInitialTotalsMap(
  activity: PodiumRankingActivity,
  teams: RankingActivityTeam[],
  initialStates: ActivityTeamStateRecord[],
  initialMovements: RankingActivityMovement[],
  initialTotals?: RankingTeamTotal[],
): Record<number, number> {
  const totals: Record<number, number> = {};
  const providedMap = new Map(
    (initialTotals ?? []).map((t) => [Number(t.team_number), Number(t.total)]),
  );
  const movementMap = new Map(
    initialMovements.map((m) => [m.team_number, m.points]),
  );
  const stateMap = new Map(initialStates.map((s) => [s.team_number, s]));

  for (const team of teams) {
    const explicit = providedMap.get(team.number);
    if (explicit !== undefined) {
      totals[team.number] = explicit;
      continue;
    }
    const movPoints = movementMap.get(team.number);
    if (movPoints !== undefined) {
      totals[team.number] = movPoints;
      continue;
    }
    if (activity.params.participation_default === "absent") {
      const st = stateMap.get(team.number);
      const participating = isTeamParticipating(st?.status, "absent");
      totals[team.number] = participating
        ? computeRanking(activity.params, {
            participated: true,
            place: st?.place ?? null,
          }).value
        : 0;
    } else {
      totals[team.number] = 0;
    }
  }
  return totals;
}

function buildServerPitchRowMap(
  activity: PodiumRankingActivity,
  teams: RankingActivityTeam[],
  states: ActivityTeamStateRecord[],
  movements: RankingActivityMovement[],
  totalsByTeam: Record<number, number>,
): Map<number, PitchTeamRow> {
  const map = new Map<number, PitchTeamRow>();
  if (activity.params.participation_default !== "absent") return map;

  const stateMap = new Map(states.map((s) => [s.team_number, s]));
  const movMap = new Map(movements.map((m) => [m.team_number, m]));

  for (const team of teams) {
    const st = stateMap.get(team.number);
    const activeMov = movMap.get(team.number);
    const effective =
      getEffectiveTeamStatus(st?.status, "absent") === "pitched" ||
      Boolean(activeMov)
        ? "pitched"
        : "upcoming";
    const place = effective === "pitched" ? (st?.place ?? null) : null;
    const points =
      effective === "pitched"
        ? (activeMov?.points ??
          computeRanking(activity.params, { participated: true, place }).value)
        : 0;
    map.set(team.number, {
      teamNumber: team.number,
      teamName: team.name,
      status: effective,
      place,
      points,
      totalHp: totalsByTeam[team.number] ?? points,
    });
  }
  return map;
}

export function PodiumRanking({
  activity: initialActivity,
  teams: initialTeams,
  initialStates,
  initialMovements = [],
  initialTotals,
  earnedCeiling: initialEarnedCeiling = null,
  currencyShort,
  previewOnly = false,
}: PodiumRankingProps) {
  const { organizer } = useOrganizer();
  const [activity, setActivity] = useState(initialActivity);
  const [earnedCeiling, setEarnedCeiling] = useState<number | null>(
    initialEarnedCeiling,
  );
  const [teams, setTeams] = useState(initialTeams);
  const [states, setStates] = useState(initialStates);
  const [movements, setMovements] = useState(initialMovements);
  const [totalsByTeam, setTotalsByTeam] = useState<Record<number, number>>(() =>
    buildInitialTotalsMap(
      initialActivity,
      initialTeams,
      initialStates,
      initialMovements,
      initialTotals,
    ),
  );
  const [pendingActionKeys, setPendingActionKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submittingFinish, setSubmittingFinish] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [closingActivity, setClosingActivity] = useState(false);

  const lastServerStatesRef = useRef<ActivityTeamStateRecord[]>(initialStates);
  const mutationSeqRef = useRef(0);
  const inFlightCountRef = useRef(0);
  const pitchSeqByTeamRef = useRef<Map<number, number>>(new Map());
  const lastServerPitchRowByTeamRef = useRef<Map<number, PitchTeamRow>>(
    buildServerPitchRowMap(
      initialActivity,
      initialTeams,
      initialStates,
      initialMovements,
      buildInitialTotalsMap(
        initialActivity,
        initialTeams,
        initialStates,
        initialMovements,
        initialTotals,
      ),
    ),
  );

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
      const nextActivity = data.activity ?? activity;
      const nextTeams = data.teams ?? teams;
      const nextStates = data.teamStates ?? states;
      const nextMovements = data.activeMovements ?? movements;

      if (data.activity) {
        setActivity(data.activity);
      }
      if (data.earnedCeiling !== undefined) {
        setEarnedCeiling(data.earnedCeiling);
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
      if (data.activeMovements && inFlightCountRef.current === 0) {
        setMovements(data.activeMovements);
      }
      if (data.teamTotals && inFlightCountRef.current === 0) {
        const nextTotals = buildInitialTotalsMap(
          nextActivity,
          nextTeams,
          nextStates,
          nextMovements,
          data.teamTotals,
        );
        setTotalsByTeam(nextTotals);
        lastServerPitchRowByTeamRef.current = buildServerPitchRowMap(
          nextActivity,
          nextTeams,
          nextStates,
          nextMovements,
          nextTotals,
        );
      }
    } catch {
      // Transient background refresh failure is non-fatal
    }
  }, [activity, movements, previewOnly, states, teams]);

  useRealtimeChannel({
    enabled: !previewOnly,
    events: ["activity_state_updated", "ranking_updated"],
    onEvent: (_event, payload) => {
      const activityId =
        typeof payload.activityId === "string" ? payload.activityId : undefined;
      if (!activityId || activityId === activity.id) {
        if (shouldSkipRealtimeEcho(`activity:${activity.id}`)) return;
        void refresh();
      }
    },
    onSync: () => {
      void refresh();
    },
  });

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
      const stData =
        st?.data && typeof st.data === "object"
          ? (st.data as Record<string, unknown>)
          : null;
      const movRes =
        activeMove?.result && typeof activeMove.result === "object"
          ? (activeMove.result as Record<string, unknown>)
          : null;
      const points = isPresentByDefault
        ? isFinished
          ? (activeMove?.points ??
            (participating ? (computed?.points ?? 0) : params.absence_points))
          : (computed?.points ?? 0)
        : participating
          ? (activeMove?.points ??
            (stData?.ceilingCapped ? 0 : (computed?.points ?? 0)))
          : 0;
      const computedPoints =
        typeof movRes?.computedPoints === "number"
          ? movRes.computedPoints
          : typeof stData?.computedPoints === "number"
            ? stData.computedPoints
            : (computed?.points ?? points);
      const ceilingCapped =
        Boolean(movRes?.ceilingCapped) ||
        Boolean(stData?.ceilingCapped) ||
        (earnedCeiling !== null && participating && computedPoints > points);
      const ceilingReached = ceilingCapped && points === 0;
      const totalHp = totalsByTeam[team.number] ?? points;

      return {
        teamNumber: team.number,
        teamName: team.name,
        effectiveStatus,
        statusLabel,
        participating,
        place,
        points,
        computedPoints,
        ceilingCapped,
        ceilingReached,
        totalHp,
      };
    });

    return {
      rows: tableRows,
      participatingCount: tableRows.filter((r) => r.participating).length,
      placeHolderMap: holderByPlace,
      completion: validation,
    };
  }, [
    earnedCeiling,
    isFinished,
    isPresentByDefault,
    movements,
    params,
    states,
    teams,
    totalsByTeam,
  ]);

  const applyPitchSnapshot = useCallback((next: PitchLiveSnapshot) => {
    setStates(next.states);
    setMovements(next.movements);
    setTotalsByTeam(next.totalsByTeam);
  }, []);

  const handlePitchChange = useCallback(
    async (teamNumber: number, pitched: boolean, place: number | null) => {
      if (isFinished || isPresentByDefault) return;

      const currentSnapshot: PitchLiveSnapshot = {
        states,
        movements,
        totalsByTeam,
      };

      if (previewOnly) {
        setError(null);
        applyPitchSnapshot(
          applyOptimisticPitchChange(
            currentSnapshot,
            params,
            teamNumber,
            pitched,
            place,
          ),
        );
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const nextSeq = (pitchSeqByTeamRef.current.get(teamNumber) ?? 0) + 1;
      pitchSeqByTeamRef.current.set(teamNumber, nextSeq);
      inFlightCountRef.current += 1;

      const rollbackRow = lastServerPitchRowByTeamRef.current.get(teamNumber);

      setError(null);
      applyPitchSnapshot(
        applyOptimisticPitchChange(
          currentSnapshot,
          params,
          teamNumber,
          pitched,
          place,
        ),
      );

      const scope = `activity:${activity.id}`;
      markLocalMutation(scope);

      try {
        const res = await apiFetch(
          `/api/tech/activities/${activity.id}/pitch-state`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizer,
              teamNumber,
              pitched,
              place: pitched ? place : null,
              seq: nextSeq,
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          updatedRow?: PitchTeamRow;
          seq?: number;
          error?: string;
        };

        const effectiveSeq = typeof data.seq === "number" ? data.seq : nextSeq;
        if (
          pitchSeqByTeamRef.current.get(teamNumber) !== effectiveSeq ||
          pitchSeqByTeamRef.current.get(teamNumber) !== nextSeq
        ) {
          return;
        }

        if (!res.ok) {
          setError(data.error ?? UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setStates((prev) =>
              mergePitchServerRow(
                { states: prev, movements, totalsByTeam },
                rollbackRow,
              ).states,
            );
            setMovements((prev) =>
              mergePitchServerRow(
                { states, movements: prev, totalsByTeam },
                rollbackRow,
              ).movements,
            );
            setTotalsByTeam((prev) => ({
              ...prev,
              [rollbackRow.teamNumber]: rollbackRow.totalHp,
            }));
          } else {
            void refresh();
          }
          return;
        }

        if (data.updatedRow) {
          const updated = data.updatedRow;
          lastServerPitchRowByTeamRef.current.set(teamNumber, updated);
          setStates((prev) =>
            mergePitchServerRow(
              { states: prev, movements, totalsByTeam },
              updated,
            ).states,
          );
          setMovements((prev) =>
            mergePitchServerRow(
              { states, movements: prev, totalsByTeam },
              updated,
            ).movements,
          );
          setTotalsByTeam((prev) => ({
            ...prev,
            [updated.teamNumber]: updated.totalHp,
          }));
          markLocalMutation(scope);
        }
      } catch {
        if (pitchSeqByTeamRef.current.get(teamNumber) === nextSeq) {
          setError(UI_TEXT.common.unexpectedError);
          if (rollbackRow) {
            setStates((prev) =>
              mergePitchServerRow(
                { states: prev, movements, totalsByTeam },
                rollbackRow,
              ).states,
            );
            setMovements((prev) =>
              mergePitchServerRow(
                { states, movements: prev, totalsByTeam },
                rollbackRow,
              ).movements,
            );
            setTotalsByTeam((prev) => ({
              ...prev,
              [rollbackRow.teamNumber]: rollbackRow.totalHp,
            }));
          }
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
      }
    },
    [
      activity.id,
      applyPitchSnapshot,
      isFinished,
      isPresentByDefault,
      movements,
      organizer,
      params,
      previewOnly,
      refresh,
      states,
      totalsByTeam,
    ],
  );

  const handleClosePitchActivity = useCallback(async () => {
    if (previewOnly) {
      setError(null);
      setActivity((prev) => ({ ...prev, status: "finished" }));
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
      markLocalMutation(`activity:${activity.id}`);
      const res = await apiFetch(
        `/api/tech/activities/${activity.id}/close-ranking`,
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
  }, [activity.id, organizer, previewOnly, refresh]);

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
            <ActivityPointsCell
              points={row.points}
              computedPoints={row.computedPoints}
              currencyShort={currencyShort}
              ceilingCapped={row.ceilingCapped}
              ceilingReached={row.ceilingReached}
              earnedCeiling={earnedCeiling}
              prefixPlus
            />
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
            <Badge variant={row.participating ? "open" : "muted"}>
              {row.participating ? "Pitched" : "Upcoming"}
            </Badge>
          ),
        },
        ...(!isFinished
          ? [
              {
                key: "action",
                header: "Action",
                cell: (row: RankingTableRow) => {
                  const disabled = !previewOnly && !organizer.trim();
                  return row.participating ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      disabled={disabled}
                      onClick={() =>
                        void handlePitchChange(row.teamNumber, false, null)
                      }
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Undo</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="primary"
                      size="md"
                      disabled={disabled}
                      onClick={() =>
                        void handlePitchChange(row.teamNumber, true, null)
                      }
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Pitched</span>
                    </Button>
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
                  disabled={!row.participating || (!previewOnly && !organizer.trim())}
                  onChange={(e) => {
                    const nextPlace = e.target.value ? Number(e.target.value) : null;
                    void handlePitchChange(row.teamNumber, true, nextPlace);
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
          cell: (row) =>
            row.participating ? (
              <ActivityPointsCell
                points={row.points}
                computedPoints={row.computedPoints}
                currencyShort={currencyShort}
                ceilingCapped={row.ceilingCapped}
                ceilingReached={row.ceilingReached}
                earnedCeiling={earnedCeiling}
                prefixPlus
              />
            ) : (
              <ActivityPointsCell
                points={0}
                currencyShort={currencyShort}
              />
            ),
        },
        {
          key: "totalHp",
          header: "Team total",
          align: "right",
          cell: (row) => (
            <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
              {`${row.totalHp} ${currencyShort}`}
            </span>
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
        description={
          isPresentByDefault
            ? undefined
            : formatPitchRankingScale(params, currencyShort)
        }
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

      {!isPresentByDefault ? (
        <Alert variant="info">
          <div className="space-y-1">
            <p>{UI_TEXT.tech.activities.pitchLiveNote}</p>
            {formatActivityCeilingNote(earnedCeiling, currencyShort) ? (
              <p>{formatActivityCeilingNote(earnedCeiling, currencyShort)}</p>
            ) : null}
          </div>
        </Alert>
      ) : formatActivityCeilingNote(earnedCeiling, currencyShort) ? (
        <Alert variant="info">
          {formatActivityCeilingNote(earnedCeiling, currencyShort)}
        </Alert>
      ) : null}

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

      {isPresentByDefault ? (
        !isFinished ? (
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
        ) : null
      ) : isFinished ? (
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
                Closing freezes pitch and podium editing while keeping all recorded HP active. Adjustments after closing go through Corrections.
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

      {!isPresentByDefault ? (
        <ConfirmDialog
          open={confirmCloseOpen}
          onClose={() => {
            if (!closingActivity) {
              setConfirmCloseOpen(false);
            }
          }}
          onConfirm={() => void handleClosePitchActivity()}
          variant="primary"
          loading={closingActivity}
          title="Close activity?"
          message="Points are already saved to each team's live total. Closing freezes pitch and podium editing so future changes must go through Corrections."
          confirmLabel="Close activity"
        />
      ) : null}
    </div>
  );
}
