"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, Edit3, PlusCircle } from "lucide-react";
import { useOrganizer } from "@/components/tech/OrganizerContext";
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
  Input,
  Modal,
  Select,
  type SelectOtherValue,
  Spinner,
  Table,
} from "@/components/ui";
import { validateManualOtherLabel } from "@/lib/activities/organizerValidation";
import { formatTeamLabel } from "@/lib/formatters";
import { formatOrdinalPlace } from "@/lib/activities/rankingState";
import { formatTechMovementBreakdown } from "@/lib/team/historyPresenter";
import { apiFetch } from "@/lib/api/client";
import { UI_TEXT } from "@/lib/i18n";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import { groupMovementChains, type MovementChain } from "@/lib/movements/chains";
import { formatMovementDisplayTitle } from "@/lib/purchases/formatters";
import type { TeamMovementsLedger } from "@/lib/movements/ledgerService";

export interface LedgerMovement {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  status: "active" | "cancelled";
  title: string | null;
  result: Record<string, unknown> | null;
  entered_by: string;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
  activity_id: string | null;
  label: string | null;
  transfer_id: string | null;
  related_team: number | null;
  replaces_id: number | null;
}

interface GroupedLedgerRow extends MovementChain<LedgerMovement> {
  id: number;
}

function formatLedgerEntryTitle(row: LedgerMovement): string {
  const base = formatMovementDisplayTitle(row.kind, row.title, row.result);
  if (row.kind === "activity" && row.result) {
    if (typeof row.result.place === "number") {
      return `${base} · ${formatOrdinalPlace(row.result.place)} place`;
    }
    if (row.result.status === "pitched") {
      const action =
        typeof row.result.actionLabel === "string" && row.result.actionLabel.trim()
          ? row.result.actionLabel.trim()
          : "Pitched";
      return `${base} · ${action}`;
    }
    if (row.result.targeted === false) {
      const count =
        typeof row.result.count === "number"
          ? row.result.count
          : typeof row.result.totalDigits === "number"
            ? row.result.totalDigits
            : null;
      if (count !== null) {
        if (row.result.unitLabel === "completion") {
          return `${base} · Done`;
        }
        return `${base} · ${count} ${count === 1 ? "time" : "times"}`;
      }
    }
    const rawDigits =
      typeof row.result.totalDigits === "number"
        ? row.result.totalDigits
        : typeof row.result.digits === "number"
          ? row.result.digits
          : typeof row.result.count === "number"
            ? row.result.count
            : null;
    if (rawDigits !== null) {
      return `${base} · ${rawDigits} ${rawDigits === 1 ? "digit" : "digits"} found`;
    }
  }
  return base;
}

function getLedgerTechBreakdown(
  row: LedgerMovement,
  teamNamesByNumber: Map<number, string>,
): string | null {
  if (row.kind !== "activity" || !row.result) return null;
  if (row.result.targeted === false) {
    return formatTechMovementBreakdown(
      "ranking",
      row.result,
      row.points,
      teamNamesByNumber,
    );
  }
  if ("digitsByTarget" in row.result || "unassignedDigits" in row.result || "digits" in row.result || "count" in row.result) {
    return formatTechMovementBreakdown(
      "capped_counter",
      row.result,
      row.points,
      teamNamesByNumber,
    );
  }
  return formatTechMovementBreakdown(
    "ranking",
    row.result,
    row.points,
    teamNamesByNumber,
  );
}

export interface CorrectionsViewProps {
  currencyShort: string;
  teams: Array<{ number: number; name: string }>;
  activities: Array<{ id: string; name: string }>;
  initialLedger?: TeamMovementsLedger | null;
}

export function CorrectionsView({
  currencyShort,
  teams,
  activities,
  initialLedger = null,
}: CorrectionsViewProps) {
  const router = useRouter();
  const { organizer } = useOrganizer();

  useRealtimeChannel({
    events: ["ranking_updated"],
    onEvent: () => {
      router.refresh();
    },
    onSync: () => {
      router.refresh();
    },
  });
  const initialTeamStr = initialLedger
    ? String(initialLedger.teamNumber)
    : teams[0]
      ? String(teams[0].number)
      : "";
  const [selectedTeam, setSelectedTeam] = useState<string>(initialTeamStr);
  const [total, setTotal] = useState<number>(initialLedger?.total ?? 0);
  const [rank, setRank] = useState<number>(initialLedger?.rank ?? 1);
  const [movements, setMovements] = useState<LedgerMovement[]>(
    initialLedger?.movements ?? [],
  );
  const [loading, setLoading] = useState<boolean>(
    Boolean(initialTeamStr) && !initialLedger,
  );
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [ledgerSuccess, setLedgerSuccess] = useState<string | null>(null);

  const teamNamesByNumber = useMemo(
    () => new Map(teams.map((t) => [t.number, t.name])),
    [teams],
  );
  const ledgerSeqRef = useRef(0);
  const groupedMovements = useMemo<GroupedLedgerRow[]>(
    () =>
      groupMovementChains(movements).map((chain) => ({
        ...chain,
        id: chain.head.id,
      })),
    [movements],
  );

  // Cancel confirmation dialog state
  const [cancelTarget, setCancelTarget] = useState<LedgerMovement | null>(null);
  const [cancelling, setCancelling] = useState(false);

  // Correction modal state
  const [correctTarget, setCorrectTarget] = useState<LedgerMovement | null>(
    null,
  );
  const [correctPoints, setCorrectPoints] = useState<string>("");
  const [correctLabel, setCorrectLabel] = useState<string>("");
  const [correctError, setCorrectError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);

  // Manual entry form state
  const [manualTeam, setManualTeam] = useState<string>(
    teams[0] ? String(teams[0].number) : "",
  );
  const [manualActivity, setManualActivity] = useState<SelectOtherValue>(() => ({
    kind: "option",
    value: activities[0]?.id ?? "",
  }));
  const [manualLabel, setManualLabel] = useState<string>("");
  const [manualPoints, setManualPoints] = useState<string>("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualSuccess, setManualSuccess] = useState<string | null>(null);
  const [manualSubmitting, setManualSubmitting] = useState(false);

  const loadTeamLedger = useCallback(async (teamNum: string) => {
    const seq = ++ledgerSeqRef.current;
    if (!teamNum) {
      setMovements([]);
      setLoading(false);
      return;
    }

    setLedgerError(null);
    try {
      const res = await apiFetch(`/api/tech/movements?teamNumber=${teamNum}`, {
        cache: "no-store",
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        total?: number;
        rank?: number;
        movements?: LedgerMovement[];
      };
      if (seq !== ledgerSeqRef.current) return;
      if (!res.ok) {
        setLedgerError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      setTotal(payload.total ?? 0);
      setRank(payload.rank ?? 1);
      setMovements(payload.movements ?? []);
    } catch {
      if (seq === ledgerSeqRef.current) {
        setLedgerError(UI_TEXT.common.unexpectedError);
      }
    } finally {
      if (seq === ledgerSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const didInitRef = useRef(false);
  useEffect(() => {
    if (didInitRef.current) return;
    didInitRef.current = true;
    if (!initialLedger && initialTeamStr) {
      const timer = setTimeout(() => {
        void loadTeamLedger(initialTeamStr);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [initialLedger, initialTeamStr, loadTeamLedger]);

  async function handleConfirmCancel() {
    if (!cancelTarget || !organizer) return;
    setCancelling(true);
    setLedgerError(null);
    setLedgerSuccess(null);

    try {
      const res = await apiFetch("/api/tech/movements/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          movementId: cancelTarget.id,
          organizer,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        transferId?: string | null;
      };
      if (!res.ok) {
        setLedgerError(payload.error ?? UI_TEXT.common.unexpectedError);
        setCancelTarget(null);
        return;
      }

      setCancelTarget(null);
      setLedgerSuccess(
        payload.transferId
          ? `${UI_TEXT.tech.corrections.cancelSuccess} (Both sides of transfer cancelled.)`
          : UI_TEXT.tech.corrections.cancelSuccess,
      );
      await loadTeamLedger(selectedTeam);
    } catch {
      setLedgerError(UI_TEXT.common.unexpectedError);
      setCancelTarget(null);
    } finally {
      setCancelling(false);
    }
  }

  function openCorrectModal(row: LedgerMovement) {
    setCorrectTarget(row);
    setCorrectPoints(String(row.points));
    setCorrectLabel(row.label ?? "");
    setCorrectError(null);
  }

  async function handleConfirmCorrect(e: React.FormEvent) {
    e.preventDefault();
    if (!correctTarget || !organizer) return;

    const pts = Number(correctPoints);
    if (!Number.isInteger(pts) || pts === 0) {
      setCorrectError("Replacement points must be a non-zero integer.");
      return;
    }

    setCorrecting(true);
    setCorrectError(null);
    setLedgerSuccess(null);

    try {
      const res = await apiFetch("/api/tech/movements/correct", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          movementId: correctTarget.id,
          points: pts,
          label: correctLabel.trim() || null,
          organizer,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) {
        setCorrectError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      setCorrectTarget(null);
      setLedgerSuccess(UI_TEXT.tech.corrections.correctSuccess);
      await loadTeamLedger(selectedTeam);
    } catch {
      setCorrectError(UI_TEXT.common.unexpectedError);
    } finally {
      setCorrecting(false);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    setManualError(null);
    setManualSuccess(null);

    if (!organizer) {
      setManualError(UI_TEXT.tech.organizerRequired);
      return;
    }

    const parsedTeam = Number(manualTeam);
    const parsedPoints = Number(manualPoints);
    if (!Number.isInteger(parsedTeam) || parsedTeam <= 0) {
      setManualError(UI_TEXT.tech.activities.selectTeamPlaceholder);
      return;
    }
    if (!Number.isInteger(parsedPoints) || parsedPoints === 0) {
      setManualError("Points must be a non-zero integer.");
      return;
    }

    let activityId: string | null = null;
    let trimmedLabel: string | null = null;

    if (manualActivity.kind === "other") {
      const check = validateManualOtherLabel(manualActivity.text);
      if (!check.ok) {
        setManualError(check.error);
        return;
      }
      activityId = null;
      trimmedLabel = check.normalized;
    } else if (manualActivity.value) {
      activityId = manualActivity.value;
      trimmedLabel = manualLabel.trim() || null;
    } else {
      setManualError("Select an activity or choose Other to enter an activity name.");
      return;
    }

    setManualSubmitting(true);
    try {
      const res = await apiFetch("/api/tech/movements/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: parsedTeam,
          activityId,
          label: trimmedLabel,
          points: parsedPoints,
          organizer,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!res.ok) {
        setManualError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      setManualSuccess(UI_TEXT.tech.corrections.manualSuccess);
      setManualPoints("");
      setManualLabel("");

      if (String(parsedTeam) === selectedTeam) {
        await loadTeamLedger(selectedTeam);
      } else {
        setSelectedTeam(String(parsedTeam));
        await loadTeamLedger(String(parsedTeam));
      }
    } catch {
      setManualError(UI_TEXT.common.unexpectedError);
    } finally {
      setManualSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {!organizer ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {/* Team Ledger & Manual Adjustment */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-7">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{UI_TEXT.tech.corrections.title}</CardTitle>
              <CardDescription>
                {UI_TEXT.tech.corrections.subtitle}
              </CardDescription>
            </div>
            {selectedTeam ? (
              <div className="flex items-center gap-2">
                <Badge variant="neutral" className="tabular-nums">
                  {`Rank #${rank}`}
                </Badge>
                <Badge variant="cyan" className="tabular-nums">
                  {`Total: ${total} ${currencyShort}`}
                </Badge>
              </div>
            ) : null}
          </div>
        </CardHeader>

        <div className="space-y-4">
          <div className="w-full sm:w-80">
            <Select
              label={UI_TEXT.tech.corrections.selectTeamLabel}
              value={selectedTeam}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedTeam(next);
                setManualTeam(next);
                setLedgerSuccess(null);
                setLedgerError(null);
                void loadTeamLedger(next);
              }}
            >
              <option value="">
                {UI_TEXT.tech.corrections.selectTeamPlaceholder}
              </option>
              {teams.map((t) => (
                <option key={t.number} value={String(t.number)}>
                  {formatTeamLabel(t.number, t.name)}
                </option>
              ))}
            </Select>
          </div>

          {ledgerError ? <Alert variant="error">{ledgerError}</Alert> : null}
          {ledgerSuccess ? (
            <Alert variant="success">{ledgerSuccess}</Alert>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 py-6 text-[var(--text-sm)] text-[var(--color-text-muted)]">
              <Spinner size="sm" />
              <span>{UI_TEXT.common.loading}</span>
            </div>
          ) : groupedMovements.length === 0 ? (
            <EmptyState title={UI_TEXT.team.historyEmpty} />
          ) : (
            <Table<GroupedLedgerRow>
              rows={groupedMovements}
              getRowKey={(r) => r.id}
              caption={UI_TEXT.tech.corrections.historyTitle}
              renderExpandedRow={(chain) => {
                const row = chain.head;
                return (
                  <div className="space-y-3 text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                      <span>ID: #{row.id}</span>
                      <span>Entered by: {row.entered_by}</span>
                      <span className="tabular-nums">
                        Created:{" "}
                        {new Date(row.created_at).toLocaleString("en-GB", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                      {row.replaces_id ? (
                        <span>Replaces movement #{row.replaces_id}</span>
                      ) : null}
                      {getLedgerTechBreakdown(row, teamNamesByNumber) ? (
                        <span className="text-[var(--color-brand-cyan)]">
                          {getLedgerTechBreakdown(row, teamNamesByNumber)}
                        </span>
                      ) : null}
                      {row.transfer_id ? (
                        <span>
                          Transfer paired with{" "}
                          {row.related_team
                            ? (() => {
                                const rel = teams.find(
                                  (t) => t.number === row.related_team,
                                );
                                return rel
                                  ? formatTeamLabel(rel.number, rel.name)
                                  : `Team ${row.related_team}`;
                              })()
                            : "?"}
                        </span>
                      ) : null}
                      {row.status === "cancelled" && row.cancelled_by ? (
                        <span className="font-medium text-[var(--color-danger-border)]">
                          Cancelled by {row.cancelled_by}
                          {row.cancelled_at
                            ? ` on ${new Date(row.cancelled_at).toLocaleString(
                                "en-GB",
                                { dateStyle: "short", timeStyle: "short" },
                              )}`
                            : ""}
                        </span>
                      ) : null}
                    </div>

                    {chain.olderRevisions.length > 0 ? (
                      <details className="border-t border-[var(--color-border-dark)] pt-2">
                        <summary className="cursor-pointer select-none font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]">
                          {`Previous revisions (${chain.olderRevisions.length})`}
                        </summary>
                        <div className="mt-2 space-y-1.5 border-l border-[var(--color-border-dark)] pl-3">
                          {chain.olderRevisions.map((rev) => (
                            <div
                              key={rev.id}
                              className="flex flex-wrap items-center justify-between gap-2 opacity-65"
                            >
                              <div className="space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="line-through">
                                    {`#${rev.id} · ${formatLedgerEntryTitle(rev)}`}
                                  </span>
                                  {rev.replaces_id ? (
                                    <span>{`(replaces #${rev.replaces_id})`}</span>
                                  ) : null}
                                  {getLedgerTechBreakdown(rev, teamNamesByNumber) ? (
                                    <span>
                                      {`· ${getLedgerTechBreakdown(rev, teamNamesByNumber)}`}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="flex flex-wrap items-center gap-2">
                                  <span>Entered by {rev.entered_by}</span>
                                  <span className="tabular-nums">
                                    {new Date(rev.created_at).toLocaleString(
                                      "en-GB",
                                      { dateStyle: "short", timeStyle: "short" },
                                    )}
                                  </span>
                                  {rev.cancelled_by ? (
                                    <span>
                                      {`· Cancelled by ${rev.cancelled_by}`}
                                      {rev.cancelled_at
                                        ? ` (${new Date(
                                            rev.cancelled_at,
                                          ).toLocaleString("en-GB", {
                                            dateStyle: "short",
                                            timeStyle: "short",
                                          })})`
                                        : ""}
                                    </span>
                                  ) : null}
                                </p>
                              </div>
                              <span className="font-semibold tabular-nums line-through">
                                {`${rev.points > 0 ? "+" : ""}${rev.points} ${currencyShort}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </div>
                );
              }}
              columns={[
                {
                  key: "entry",
                  header: "Entry",
                  cell: (chain) => {
                    const row = chain.head;
                    return (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-medium ${
                              row.status === "cancelled"
                                ? "line-through text-[var(--color-text-muted)]"
                                : "text-[var(--color-text-primary)]"
                            }`}
                          >
                            {formatLedgerEntryTitle(row)}
                          </span>
                          <Badge variant="muted">{row.kind}</Badge>
                          {chain.olderRevisions.length > 0 ? (
                            <Badge variant="blue">
                              {`${chain.olderRevisions.length + 1} revisions`}
                            </Badge>
                          ) : row.replaces_id ? (
                            <Badge variant="blue">{`Replaces #${row.replaces_id}`}</Badge>
                          ) : null}
                          {row.status === "cancelled" ? (
                            <Badge variant="danger">Cancelled</Badge>
                          ) : (
                            <Badge variant="open">Active</Badge>
                          )}
                        </div>
                        {row.status === "cancelled" && row.cancelled_by ? (
                          <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                            Cancelled by {row.cancelled_by}
                            {row.cancelled_at
                              ? ` (${new Date(row.cancelled_at).toLocaleString(
                                  "en-GB",
                                  { dateStyle: "short", timeStyle: "short" },
                                )})`
                              : ""}
                          </p>
                        ) : null}
                      </div>
                    );
                  },
                },
                {
                  key: "points",
                  header: currencyShort,
                  align: "right",
                  cell: (chain) => {
                    const row = chain.head;
                    const isCeilingCapped =
                      Boolean(row.result?.ceilingCapped || row.result?.capped) &&
                      typeof row.result?.computedPoints === "number" &&
                      row.result.computedPoints !== row.points;
                    return (
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <span
                          className={`font-semibold tabular-nums ${
                            row.status === "cancelled"
                              ? "line-through text-[var(--color-text-muted)]"
                              : "text-[var(--color-brand-cyan)]"
                          }`}
                        >
                          {`${row.points > 0 ? "+" : ""}${row.points} ${currencyShort}`}
                        </span>
                        {isCeilingCapped ? (
                          <Badge variant="warning" className="tabular-nums">
                            {`computed ${row.result?.computedPoints}`}
                          </Badge>
                        ) : null}
                      </div>
                    );
                  },
                },
                {
                  key: "actions",
                  header: "Actions",
                  align: "right",
                  cell: (chain) => {
                    const row = chain.head;
                    return row.status === "active" ? (
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {row.kind !== "transfer" &&
                        row.kind !== "slot_purchase" &&
                        row.kind !== "time_purchase" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!organizer}
                            onClick={() => openCorrectModal(row)}
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{UI_TEXT.tech.corrections.correctButton}</span>
                          </Button>
                        ) : null}
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={!organizer}
                          onClick={() => setCancelTarget(row)}
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{UI_TEXT.tech.corrections.cancelButton}</span>
                        </Button>
                      </div>
                    ) : (
                      <span className="text-[var(--text-xs)] text-[var(--color-disabled)]">
                        —
                      </span>
                    );
                  },
                },
              ]}
            />
          )}
        </div>
      </Card>

      {/* Manual Point Adjustment */}
      <Card className="lg:col-span-5">
        <CardHeader>
          <CardTitle>{UI_TEXT.tech.corrections.manualTitle}</CardTitle>
          <CardDescription>
            {UI_TEXT.tech.corrections.manualDesc}
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleManualSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <Select
              label={UI_TEXT.tech.corrections.selectTeamLabel}
              value={manualTeam}
              onChange={(e) => setManualTeam(e.target.value)}
              required
            >
              <option value="">
                {UI_TEXT.tech.corrections.selectTeamPlaceholder}
              </option>
              {teams.map((t) => (
                <option key={t.number} value={String(t.number)}>
                  {formatTeamLabel(t.number, t.name)}
                </option>
              ))}
            </Select>

            <Select
              label={UI_TEXT.tech.corrections.manualActivityLabel}
              allowOther
              otherLabel="Other..."
              otherPlaceholder="Activity name"
              otherMaxLength={60}
              otherValidate={(raw) => {
                const check = validateManualOtherLabel(raw);
                return check.ok ? null : check.error;
              }}
              placeholder="Select an activity..."
              value={manualActivity}
              onChange={setManualActivity}
            >
              {activities.map((act) => (
                <option key={act.id} value={act.id}>
                  {act.name}
                </option>
              ))}
            </Select>

            <Input
              label={UI_TEXT.tech.corrections.manualPointsLabel}
              type="number"
              step={1}
              placeholder="e.g. 5 or -5"
              value={manualPoints}
              onChange={(e) => setManualPoints(e.target.value)}
              required
            />

            {manualActivity.kind === "option" ? (
              <Input
                label={UI_TEXT.tech.corrections.manualCustomLabel}
                placeholder="Optional note (defaults to activity name)"
                value={manualLabel}
                onChange={(e) => setManualLabel(e.target.value)}
              />
            ) : null}
          </div>

          {manualError ? <Alert variant="error">{manualError}</Alert> : null}
          {manualSuccess ? (
            <Alert variant="success">{manualSuccess}</Alert>
          ) : null}

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              loading={manualSubmitting}
              disabled={!organizer}
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              <span>{UI_TEXT.tech.corrections.manualSubmit}</span>
            </Button>
          </div>
        </form>
      </Card>
      </div>

      {/* Cancel Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleConfirmCancel()}
        variant="danger"
        loading={cancelling}
        title={UI_TEXT.tech.corrections.cancelConfirmTitle}
        message={
          cancelTarget?.transfer_id
            ? `${UI_TEXT.tech.corrections.cancelConfirmMessage} ${UI_TEXT.tech.corrections.cancelTransferWarning}`
            : UI_TEXT.tech.corrections.cancelConfirmMessage
        }
        confirmLabel={UI_TEXT.tech.corrections.cancelButton}
      />

      {/* Correct Movement Modal */}
      <Modal
        open={Boolean(correctTarget)}
        onClose={() => setCorrectTarget(null)}
        title={UI_TEXT.tech.corrections.correctModalTitle}
        description={UI_TEXT.tech.corrections.correctModalDesc}
      >
        <form onSubmit={handleConfirmCorrect} className="space-y-4">
          <Input
            label={UI_TEXT.tech.corrections.newPointsLabel}
            type="number"
            step={1}
            value={correctPoints}
            onChange={(e) => setCorrectPoints(e.target.value)}
            required
          />

          <Input
            label={UI_TEXT.tech.corrections.newLabelLabel}
            value={correctLabel}
            onChange={(e) => setCorrectLabel(e.target.value)}
            required={correctTarget?.kind === "manual"}
          />

          {correctError ? <Alert variant="error">{correctError}</Alert> : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              disabled={correcting}
              onClick={() => setCorrectTarget(null)}
            >
              {UI_TEXT.common.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={correcting}
              disabled={!organizer}
            >
              {UI_TEXT.common.confirm}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
