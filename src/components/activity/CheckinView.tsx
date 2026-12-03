"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  RotateCcw,
  Search,
  UserCheck,
  X,
} from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  type TableColumn,
} from "@/components/ui";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import type { CheckinSnapshot } from "@/lib/activities/checkinState";
import {
  applyOptimisticCheckinCancel,
  applyOptimisticCheckinValidate,
} from "@/lib/activities/optimistic";
import { formatOrdinalPlace } from "@/lib/activities/rankingState";
import {
  apiFetch,
  markLocalMutation,
  shouldSkipRealtimeEcho,
} from "@/lib/api/client";
import { formatAlgiersTime, formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import {
  computeCheckinStandings,
  type CheckinTeamInput,
  type CheckinTeamStanding,
  type CheckinTeamStatus,
  type CheckinValidationRecord,
} from "@/lib/rules";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { ActivityHeader } from "./ActivityHeader";
import {
  ConfirmationScreen,
  type ConfirmationEntry,
} from "./ConfirmationScreen";
import { TeamActivityTable, type TeamActivityRowBase } from "./TeamActivityTable";

export interface CheckinViewProps {
  initialSnapshot: CheckinSnapshot;
  currencyShort: string;
  previewOnly?: boolean;
}

interface CheckinTableRow extends TeamActivityRowBase {
  validatedCount: number;
  totalMembers: number;
  hasZeroMembers: boolean;
  status: CheckinTeamStatus;
  completionTime: string | null;
  bonusRank: number | null;
  points: number;
  members: CheckinTeamStanding["members"];
}

function formatCheckinStatusLabel(status: CheckinTeamStatus): string {
  switch (status) {
    case "complete":
      return "Complete";
    case "incomplete":
      return "Incomplete";
    case "not_arrived":
    default:
      return "Not arrived";
  }
}

function toCheckinTeams(standings: CheckinTeamStanding[]): CheckinTeamInput[] {
  return standings.map((s) => ({
    number: s.teamNumber,
    name: s.teamName,
    members: s.members.map((m) => ({ id: m.id, name: m.name })),
  }));
}

function extractInitialValidations(
  standings: CheckinTeamStanding[],
): CheckinValidationRecord[] {
  const records: CheckinValidationRecord[] = [];
  for (const team of standings) {
    for (const member of team.members) {
      if (member.validated && member.validationId !== null && member.validatedAt) {
        records.push({
          id: member.validationId,
          team_number: team.teamNumber,
          member_id: member.id,
          validated_at: member.validatedAt,
          validated_by: member.validatedBy ?? "Organizer Preview",
          cancelled: false,
        });
      }
    }
  }
  return records;
}

interface CheckinMemberCardProps {
  teamNumber: number;
  member: CheckinTeamStanding["members"][number];
  matchesSearch: boolean;
  isFinished: boolean;
  isPending: boolean;
  organizerReady: boolean;
  onValidate: (teamNumber: number, memberId: number) => void;
  onCancel: (validationId: number) => void;
}

const CheckinMemberCard = memo(function CheckinMemberCard({
  teamNumber,
  member,
  matchesSearch,
  isFinished,
  isPending,
  organizerReady,
  onValidate,
  onCancel,
}: CheckinMemberCardProps) {
  return (
    <div
      className={`flex min-h-14 flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border px-3.5 py-2.5 ${
        matchesSearch
          ? "border-[var(--color-brand-cyan)] bg-[var(--color-surface-dark)]"
          : "border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
      }`}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-bold text-[var(--color-text-primary)]">
          {member.name}
        </p>
        {member.validated ? (
          <p className="flex items-center gap-1.5 text-[var(--text-xs)] tabular-nums text-[var(--color-brand-cyan)]">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {`Validated at ${formatAlgiersTime(member.validatedAt)}`}
              {member.validatedBy ? ` · ${member.validatedBy}` : ""}
            </span>
          </p>
        ) : (
          <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
            Not validated yet
          </p>
        )}
      </div>

      {isFinished ? (
        <Badge variant={member.validated ? "open" : "muted"}>
          {member.validated ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatAlgiersTime(member.validatedAt)}</span>
            </>
          ) : (
            <span>Absent</span>
          )}
        </Badge>
      ) : member.validated && member.validationId !== null ? (
        <Button
          type="button"
          variant="secondary"
          size="md"
          loading={isPending}
          disabled={isPending || !organizerReady}
          onClick={() => onCancel(member.validationId!)}
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>Cancel</span>
        </Button>
      ) : (
        <Button
          type="button"
          variant="primary"
          size="md"
          loading={isPending}
          disabled={isPending || !organizerReady}
          onClick={() => onValidate(teamNumber, member.id)}
        >
          <UserCheck className="h-4 w-4" aria-hidden="true" />
          <span>Validate</span>
        </Button>
      )}
    </div>
  );
});

export function CheckinView({
  initialSnapshot,
  currencyShort,
  previewOnly = false,
}: CheckinViewProps) {
  const { organizer } = useOrganizer();
  const [snapshot, setSnapshot] = useState<CheckinSnapshot>(initialSnapshot);
  const [previewValidations, setPreviewValidations] = useState<
    CheckinValidationRecord[]
  >(() => extractInitialValidations(initialSnapshot.standings));
  const [searchQuery, setSearchQuery] = useState("");
  const [manualExpandedKeys, setManualExpandedKeys] = useState<
    Set<string | number>
  >(() => new Set());
  const [pendingMemberIds, setPendingMemberIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [pendingValidationIds, setPendingValidationIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submittingFinish, setSubmittingFinish] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const lastServerSnapshotRef = useRef<CheckinSnapshot>(initialSnapshot);
  const mutationSeqRef = useRef(0);
  const inFlightCountRef = useRef(0);

  const isFinished = snapshot.activity.status === "finished";
  const effectiveOrganizer = previewOnly
    ? organizer || "Organizer Preview"
    : organizer;

  const refresh = useCallback(async () => {
    if (previewOnly) return;
    try {
      const res = await fetch(
        `/api/tech/activities/${snapshot.activity.id}/checkin`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const next = (await res.json()) as CheckinSnapshot;
      lastServerSnapshotRef.current = next;
      if (inFlightCountRef.current === 0) {
        setSnapshot(next);
      }
    } catch {
      // Non-fatal background sync error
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

  const applyPreviewValidations = useCallback(
    (nextValidations: CheckinValidationRecord[]) => {
      setPreviewValidations(nextValidations);
      const baseTeams = toCheckinTeams(snapshot.standings);
      const recomputed = computeCheckinStandings(
        baseTeams,
        nextValidations,
        snapshot.activity.params,
      );
      setSnapshot((prev) => ({
        ...prev,
        standings: recomputed,
        bonusAwardedCount: recomputed.filter((s) => s.bonusRank !== null).length,
        zeroMemberTeamNumbers: recomputed
          .filter((s) => s.hasZeroMembers)
          .map((s) => s.teamNumber),
      }));
    },
    [snapshot.activity.params, snapshot.standings],
  );

  const handleValidateMember = useCallback(
    async (teamNumber: number, memberId: number) => {
      if (isFinished) return;

      if (previewOnly) {
        setError(null);
        if (
          previewValidations.some(
            (v) => v.member_id === memberId && !v.cancelled,
          )
        ) {
          setError("This member has already been validated.");
          return;
        }
        const nextId =
          previewValidations.reduce((acc, v) => Math.max(acc, v.id), 0) + 1;
        applyPreviewValidations([
          ...previewValidations,
          {
            id: nextId,
            team_number: teamNumber,
            member_id: memberId,
            validated_at: new Date().toISOString(),
            validated_by: effectiveOrganizer,
            cancelled: false,
          },
        ]);
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const seq = ++mutationSeqRef.current;
      inFlightCountRef.current += 1;
      setError(null);
      setPendingMemberIds((prev) => {
        const next = new Set(prev);
        next.add(Number(memberId));
        return next;
      });
      setSnapshot((prev) =>
        applyOptimisticCheckinValidate(prev, {
          teamNumber: Number(teamNumber),
          memberId: Number(memberId),
          organizer,
        }),
      );

      const scope = `activity:${snapshot.activity.id}`;
      markLocalMutation(scope);

      try {
        const res = await apiFetch(
          `/api/tech/activities/${snapshot.activity.id}/checkin/validate`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizer,
              teamNumber: Number(teamNumber),
              memberId: Number(memberId),
            }),
          },
        );
        const data = (await res.json()) as Partial<CheckinSnapshot> & {
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? UI_TEXT.common.unexpectedError);
          if (seq === mutationSeqRef.current) {
            setSnapshot(lastServerSnapshotRef.current);
          } else {
            void refresh();
          }
          return;
        }
        if (data.standings) {
          const authoritative = data as CheckinSnapshot;
          lastServerSnapshotRef.current = authoritative;
          if (seq === mutationSeqRef.current) {
            setSnapshot(authoritative);
          }
          markLocalMutation(scope);
        }
      } catch {
        setError(UI_TEXT.common.unexpectedError);
        if (seq === mutationSeqRef.current) {
          setSnapshot(lastServerSnapshotRef.current);
        } else {
          void refresh();
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        setPendingMemberIds((prev) => {
          const next = new Set(prev);
          next.delete(Number(memberId));
          return next;
        });
      }
    },
    [
      applyPreviewValidations,
      effectiveOrganizer,
      isFinished,
      organizer,
      previewOnly,
      previewValidations,
      refresh,
      snapshot.activity.id,
    ],
  );

  const handleCancelValidation = useCallback(
    async (validationId: number) => {
      if (isFinished) return;

      if (previewOnly) {
        setError(null);
        applyPreviewValidations(
          previewValidations.map((v) =>
            v.id === validationId ? { ...v, cancelled: true } : v,
          ),
        );
        return;
      }

      if (!organizer.trim()) {
        setError(UI_TEXT.tech.organizerRequired);
        return;
      }

      const seq = ++mutationSeqRef.current;
      inFlightCountRef.current += 1;
      setError(null);
      setPendingValidationIds((prev) => {
        const next = new Set(prev);
        next.add(Number(validationId));
        return next;
      });
      setSnapshot((prev) =>
        applyOptimisticCheckinCancel(prev, Number(validationId)),
      );

      const scope = `activity:${snapshot.activity.id}`;
      markLocalMutation(scope);

      try {
        const res = await apiFetch(
          `/api/tech/activities/${snapshot.activity.id}/checkin/cancel`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizer,
              validationId: Number(validationId),
            }),
          },
        );
        const data = (await res.json()) as Partial<CheckinSnapshot> & {
          error?: string;
        };
        if (!res.ok) {
          setError(data.error ?? UI_TEXT.common.unexpectedError);
          if (seq === mutationSeqRef.current) {
            setSnapshot(lastServerSnapshotRef.current);
          } else {
            void refresh();
          }
          return;
        }
        if (data.standings) {
          const authoritative = data as CheckinSnapshot;
          lastServerSnapshotRef.current = authoritative;
          if (seq === mutationSeqRef.current) {
            setSnapshot(authoritative);
          }
          markLocalMutation(scope);
        }
      } catch {
        setError(UI_TEXT.common.unexpectedError);
        if (seq === mutationSeqRef.current) {
          setSnapshot(lastServerSnapshotRef.current);
        } else {
          void refresh();
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        setPendingValidationIds((prev) => {
          const next = new Set(prev);
          next.delete(Number(validationId));
          return next;
        });
      }
    },
    [
      applyPreviewValidations,
      isFinished,
      organizer,
      previewOnly,
      previewValidations,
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
      const scope = `activity:${snapshot.activity.id}`;
      markLocalMutation(scope);
      const res = await apiFetch(
        `/api/tech/activities/${snapshot.activity.id}/checkin/finish`,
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

  const { filteredRows, expandedKeys } = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const rows: CheckinTableRow[] = [];
    const activeExpanded = new Set<string | number>(manualExpandedKeys);

    for (const s of snapshot.standings) {
      const teamLabel = formatTeamLabel(s.teamNumber, s.teamName).toLowerCase();
      const matchingMembers = query
        ? s.members.filter((m) => m.name.toLowerCase().includes(query))
        : [];
      const teamMatches = !query || teamLabel.includes(query);

      if (teamMatches || matchingMembers.length > 0) {
        rows.push({
          teamNumber: s.teamNumber,
          teamName: s.teamName,
          validatedCount: s.validatedCount,
          totalMembers: s.totalMembers,
          hasZeroMembers: s.hasZeroMembers,
          status: s.status,
          completionTime: s.completionTime,
          bonusRank: s.bonusRank,
          points: s.points,
          members: s.members,
        });

        if (query && matchingMembers.length > 0) {
          activeExpanded.add(s.teamNumber);
        }
      }
    }

    return { filteredRows: rows, expandedKeys: activeExpanded };
  }, [manualExpandedKeys, searchQuery, snapshot.standings]);

  function toggleTeamRow(key: string | number) {
    setManualExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const progressBanner = isFinished
    ? `Check-in finished, ${snapshot.bonusAwardedCount}/${snapshot.bonusLimit} bonus places awarded`
    : `Check-in open, ${snapshot.bonusAwardedCount}/${snapshot.bonusLimit} bonus places awarded`;

  const participatingTeamsCount = snapshot.standings.filter(
    (s) => s.validatedCount >= snapshot.activity.params.min_validated_members,
  ).length;

  const confirmationEntries: ConfirmationEntry[] = snapshot.standings.map((s) => ({
    teamNumber: s.teamNumber,
    teamName: s.teamName,
    statusLabel: formatCheckinStatusLabel(s.status),
    placeLabel: s.bonusRank !== null ? formatOrdinalPlace(s.bonusRank) : "—",
    resultSummary: `${s.validatedCount}/${s.totalMembers} members`,
    points: s.points,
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
          recordedCount={participatingTeamsCount}
          totalTeams={snapshot.standings.length}
          progressLabel={progressBanner}
        />

        <ConfirmationScreen
          title={`Finish ${snapshot.activity.name}`}
          description="Confirm final team check-in statuses, bonus places, and HP. Post-finish changes go through Corrections."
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

  const columns: TableColumn<CheckinTableRow>[] = [
    {
      key: "team",
      header: "Team",
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-[var(--color-text-primary)]">
            {formatTeamLabel(row.teamNumber, row.teamName)}
          </span>
          {row.hasZeroMembers ? (
            <Badge variant="closed">No members</Badge>
          ) : null}
        </div>
      ),
    },
    {
      key: "present",
      header: "Present",
      cell: (row) => (
        <span className="font-bold tabular-nums text-[var(--color-text-primary)]">
          {`${row.validatedCount}/${row.totalMembers}`}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => (
        <Badge
          variant={
            row.status === "complete"
              ? "open"
              : row.status === "incomplete"
                ? "cyan"
                : "closed"
          }
        >
          {formatCheckinStatusLabel(row.status)}
        </Badge>
      ),
    },
    {
      key: "completionTime",
      header: "Completion time",
      cell: (row) => (
        <span className="tabular-nums text-[var(--color-text-muted)]">
          {formatAlgiersTime(row.completionTime, "—")}
        </span>
      ),
    },
    {
      key: "place",
      header: "Place",
      align: "right",
      cell: (row) =>
        row.bonusRank !== null ? (
          <Badge variant="cyan">{formatOrdinalPlace(row.bonusRank)}</Badge>
        ) : (
          <span className="text-[var(--color-text-muted)]">—</span>
        ),
    },
  ];

  const zeroMemberLabels = snapshot.zeroMemberTeamNumbers.map((num) => {
    const team = snapshot.standings.find((s) => s.teamNumber === num);
    return team ? formatTeamLabel(team.teamNumber, team.teamName) : `Team ${num}`;
  });

  const normalizedQuery = searchQuery.trim().toLowerCase();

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
        recordedCount={participatingTeamsCount}
        totalTeams={snapshot.standings.length}
        progressLabel={progressBanner}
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

      {zeroMemberLabels.length > 0 ? (
        <Alert variant="warning">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {`Team(s) with zero configured members cannot become complete: ${zeroMemberLabels.join(", ")}.`}
            </span>
          </div>
        </Alert>
      ) : null}

      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Input
              label="Search member or team"
              placeholder="Type a member name or team name to filter..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          {searchQuery ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => setSearchQuery("")}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Clear</span>
            </Button>
          ) : null}
        </div>

        {filteredRows.length === 0 ? (
          <EmptyState
            icon={<Search className="h-7 w-7" aria-hidden="true" />}
            title="No matching teams or members"
            description="Adjust the search query or clear it to show all teams."
            action={
              searchQuery ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setSearchQuery("")}
                >
                  Clear search
                </Button>
              ) : undefined
            }
          />
        ) : (
          <TeamActivityTable<CheckinTableRow>
            readOnly={isFinished}
            rows={filteredRows}
            columns={columns}
            expandedKeys={expandedKeys}
            onToggleExpand={toggleTeamRow}
            caption={`${snapshot.activity.name} team check-in table`}
            renderExpandedRow={(row) => {
              if (row.members.length === 0) {
                return (
                  <Alert variant="warning">
                    This team has zero members in the configuration and cannot
                    become complete.
                  </Alert>
                );
              }

              return (
                <div className="space-y-2.5">
                  <p className="text-[var(--text-xs)] font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                    Members
                  </p>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {row.members.map((member) => {
                      const matchesSearch =
                        normalizedQuery.length > 0 &&
                        member.name.toLowerCase().includes(normalizedQuery);
                      const isPending =
                        pendingMemberIds.has(member.id) ||
                        (member.validationId !== null &&
                          pendingValidationIds.has(member.validationId));

                      return (
                        <CheckinMemberCard
                          key={member.id}
                          teamNumber={row.teamNumber}
                          member={member}
                          matchesSearch={matchesSearch}
                          isFinished={isFinished}
                          isPending={isPending}
                          organizerReady={previewOnly || Boolean(organizer.trim())}
                          onValidate={(tNum, mId) =>
                            void handleValidateMember(tNum, mId)
                          }
                          onCancel={(vId) => void handleCancelValidation(vId)}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            }}
          />
        )}
      </Card>

      {isFinished ? (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
              This check-in is closed. To modify recorded HP after closing, use
              Corrections.
            </p>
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
                Finish check-in and award HP
              </p>
              <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                {`${participatingTeamsCount} team(s) with at least ${snapshot.activity.params.min_validated_members} validated member(s) will receive HP movements. Teams with 0 validated members receive ${snapshot.activity.params.absence_points} ${currencyShort} and no movement.`}
              </p>
            </div>

            <Button
              type="button"
              variant="primary"
              size="lg"
              disabled={
                pendingMemberIds.size > 0 ||
                pendingValidationIds.size > 0 ||
                (!previewOnly && !organizer.trim())
              }
              onClick={() => {
                setFinishError(null);
                setConfirming(true);
              }}
            >
              Finish check-in
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
