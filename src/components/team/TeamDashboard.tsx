"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Clock, History, ListOrdered, Lock, Pencil, RotateCcw, Users } from "lucide-react";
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
  LiveConnectionBadge,
  Modal,
  Table,
  type TableColumn,
} from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatAlgiersTime,
  formatDefaultTeamName,
  formatTeamLabel,
  isDefaultTeamName,
} from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";
import { groupMovementChains } from "@/lib/movements/chains";
import {
  normalizeTeamName,
  TEAM_NAME_MAX_LENGTH,
  unicodeCodePointLength,
  validateTeamNameFormat,
} from "@/lib/teams/nameValidation";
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
  defaultNameTemplate?: string;
}

export function TeamDashboard({
  initialData,
  readOnlyTechView = false,
  previewOnly = false,
  defaultNameTemplate = DEFAULT_TEAM_NAME_TEMPLATE,
}: TeamDashboardProps) {
  const router = useRouter();
  const [data, setData] = useState<TeamDashboardPayload>(initialData);
  const [resettingAttempts, setResettingAttempts] = useState(false);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);

  const [resetNameOpen, setResetNameOpen] = useState(false);
  const [resettingName, setResettingName] = useState(false);

  const [inlineEditing, setInlineEditing] = useState(false);
  const [inlineValue, setInlineValue] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [savingInlineRename, setSavingInlineRename] = useState(false);
  const [inlineSuccess, setInlineSuccess] = useState<string | null>(null);

  const currencyShort = data.labels.currency_short;
  const teamIsUnnamed = isDefaultTeamName(data.team, defaultNameTemplate);
  const normalizedRename = normalizeTeamName(renameValue);
  const renameCharCount = unicodeCodePointLength(normalizedRename);
  const renameOverLimit = renameCharCount > TEAM_NAME_MAX_LENGTH;
  const normalizedInline = normalizeTeamName(inlineValue);
  const inlineCharCount = unicodeCodePointLength(normalizedInline);
  const inlineOverLimit = inlineCharCount > TEAM_NAME_MAX_LENGTH;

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
      if (
        !readOnlyTechView &&
        isDefaultTeamName(payload.team, defaultNameTemplate)
      ) {
        router.replace("/team/setup");
        router.refresh();
        return;
      }
      setData(payload);
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    }
  }, [data.team.number, defaultNameTemplate, previewOnly, readOnlyTechView, router]);

  function startInlineRename() {
    if (readOnlyTechView || previewOnly || savingInlineRename) return;
    setInlineValue(teamIsUnnamed ? "" : data.team.name);
    setInlineError(null);
    setInlineSuccess(null);
    setInlineEditing(true);
  }

  function cancelInlineRename() {
    if (savingInlineRename) return;
    setInlineEditing(false);
    setInlineValue(data.team.name);
    setInlineError(null);
  }

  async function handleInlineRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (readOnlyTechView || previewOnly || savingInlineRename) return;
    setInlineError(null);
    setInlineSuccess(null);

    const check = validateTeamNameFormat(inlineValue);
    if (!check.ok) {
      setInlineError(check.error);
      return;
    }

    if (check.normalizedName === data.team.name) {
      setInlineEditing(false);
      return;
    }

    setSavingInlineRename(true);
    try {
      const res = await apiFetch("/api/team/name", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: check.normalizedName,
          expectedCurrentName: data.team.name,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        team?: { number: number; name: string };
      };
      if (!res.ok) {
        setInlineError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      const nextName = payload.team?.name ?? check.normalizedName;
      setData((prev) => ({
        ...prev,
        team: { ...prev.team, name: nextName },
      }));
      setInlineEditing(false);
      setInlineError(null);
      setError(null);
      setInlineSuccess(`Team name updated to "${nextName}".`);
      router.refresh();
    } catch {
      setInlineError(UI_TEXT.common.unexpectedError);
    } finally {
      setSavingInlineRename(false);
    }
  }

  function openRenameModal() {
    setRenameValue(teamIsUnnamed ? "" : data.team.name);
    setRenameError(null);
    setRenameOpen(true);
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!readOnlyTechView || previewOnly || renaming) return;
    setRenameError(null);

    const check = validateTeamNameFormat(renameValue);
    if (!check.ok) {
      setRenameError(check.error);
      return;
    }

    setRenaming(true);
    try {
      const res = await apiFetch(
        `/api/tech/teams/${data.team.number}/rename`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: check.normalizedName }),
        },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        team?: { number: number; name: string };
      };
      if (!res.ok) {
        setRenameError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      const nextName = payload.team?.name ?? check.normalizedName;
      setData((prev) => ({
        ...prev,
        team: { ...prev.team, name: nextName },
      }));
      setRenameOpen(false);
      setError(null);
      setResetSuccess(`Team name updated to "${nextName}".`);
      router.refresh();
    } catch {
      setRenameError(UI_TEXT.common.unexpectedError);
    } finally {
      setRenaming(false);
    }
  }

  async function handleResetNameConfirm() {
    if (!readOnlyTechView || previewOnly || resettingName) return;
    setResettingName(true);
    setError(null);
    setResetSuccess(null);
    try {
      const res = await apiFetch(
        `/api/tech/teams/${data.team.number}/reset-name`,
        { method: "POST" },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        team?: { number: number; name: string };
      };
      if (!res.ok) {
        setResetNameOpen(false);
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      const nextName =
        payload.team?.name ??
        formatDefaultTeamName(data.team.number, defaultNameTemplate);
      setData((prev) => ({
        ...prev,
        team: { ...prev.team, name: nextName },
      }));
      setResetNameOpen(false);
      setResetSuccess(
        `Team name reset to ${nextName}. The team will choose a new name on their next screen load.`,
      );
      router.refresh();
    } catch {
      setResetNameOpen(false);
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setResettingName(false);
    }
  }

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

  const connectionState = useRealtimeChannel({
    enabled: !previewOnly,
    events: [
      "ranking_updated",
      "activity_state_updated",
      "evaluation_window_updated",
    ],
    onEvent: () => {
      void refresh();
    },
    onSync: () => {
      void refresh();
    },
  });

  const activityColumns: TableColumn<TeamActivitySummaryRow>[] = [
    {
      key: "activity",
      header: "Activity",
      cell: (row) => (
        <span className="font-medium text-[var(--color-text-primary)]">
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
            className={`font-semibold tabular-nums ${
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
              className={`font-medium ${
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
            className={`font-semibold tabular-nums ${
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
      {inlineSuccess ? <Alert variant="success">{inlineSuccess}</Alert> : null}
      {resetSuccess ? <Alert variant="success">{resetSuccess}</Alert> : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              {!readOnlyTechView && !previewOnly && inlineEditing ? (
                <form
                  onSubmit={(e) => void handleInlineRenameSubmit(e)}
                  className="w-full max-w-[var(--layout-max-width-form)] space-y-[var(--space-2)]"
                >
                  <Input
                    label="Team name"
                    labelAddon={
                      <span
                        aria-live="polite"
                        className={`text-[var(--text-xs)] tabular-nums ${
                          inlineOverLimit
                            ? "font-bold text-[var(--color-danger-border)]"
                            : "text-[var(--color-text-muted)]"
                        }`}
                      >
                        {inlineCharCount}/{TEAM_NAME_MAX_LENGTH}
                      </span>
                    }
                    dir="auto"
                    autoFocus
                    placeholder="e.g. Pioneers"
                    value={inlineValue}
                    disabled={savingInlineRename}
                    onChange={(e) => {
                      setInlineValue(e.target.value);
                      if (inlineError) setInlineError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        e.preventDefault();
                        cancelInlineRename();
                      }
                    }}
                    error={inlineError ?? undefined}
                    hint="2–30 characters using letters, numbers, spaces, or - _ . ' & !."
                  />
                  <div className="flex flex-wrap items-center gap-[var(--space-2)]">
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      loading={savingInlineRename}
                    >
                      {UI_TEXT.common.save}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={savingInlineRename}
                      onClick={cancelInlineRename}
                    >
                      {UI_TEXT.common.cancel}
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <CardTitle dir="auto">
                    {!readOnlyTechView && !previewOnly ? (
                      <button
                        type="button"
                        onClick={startInlineRename}
                        aria-label={`Change team name: ${formatTeamLabel(
                          data.team.number,
                          data.team.name,
                          defaultNameTemplate,
                        )}`}
                        title="Click to change team name"
                        className="group inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-sm)] text-left text-[var(--color-text-primary)] transition-colors hover:text-[var(--color-brand-cyan)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus)] cursor-pointer"
                      >
                        <span dir="auto">
                          {formatTeamLabel(
                            data.team.number,
                            data.team.name,
                            defaultNameTemplate,
                          )}
                        </span>
                        <Pencil
                          className="h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-colors group-hover:text-[var(--color-brand-cyan)]"
                          aria-hidden="true"
                        />
                      </button>
                    ) : (
                      formatTeamLabel(
                        data.team.number,
                        data.team.name,
                        defaultNameTemplate,
                      )
                    )}
                  </CardTitle>
                  <LiveConnectionBadge state={connectionState} />
                </>
              )}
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
                  onClick={openRenameModal}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Rename team</span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={teamIsUnnamed}
                  onClick={() => setResetNameOpen(true)}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset name</span>
                </Button>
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
                  className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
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
          <span className="font-medium text-[var(--color-text-primary)]">
            {UI_TEXT.team.membersLabel}:
          </span>
          <span>
            {data.members.length > 0
              ? data.members.map((m) => m.name).join(", ")
              : "No members assigned yet"}
          </span>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ListOrdered
                className="h-4 w-4 text-[var(--color-brand-cyan)]"
                aria-hidden="true"
              />
              <CardTitle>Presentation order</CardTitle>
            </div>
            {data.presentationOrder ? (
              <Badge
                variant={
                  data.presentationOrder.status === "current"
                    ? "open"
                    : data.presentationOrder.status === "finished"
                      ? "muted"
                      : "cyan"
                }
              >
                {data.presentationOrder.status === "current"
                  ? "Now presenting"
                  : data.presentationOrder.status === "finished"
                    ? "Finished"
                    : "Upcoming"}
              </Badge>
            ) : (
              <Badge variant="muted">Pending</Badge>
            )}
          </div>
          <CardDescription>
            Assigned by organizers. Updates automatically when the schedule
            changes.
          </CardDescription>
        </CardHeader>

        {data.presentationOrder ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[var(--text-lg)] font-semibold text-[var(--color-text-primary)]">
                {readOnlyTechView
                  ? "Presentation order: "
                  : "Your presentation order: "}
                <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                  #{data.presentationOrder.position}
                </span>
              </p>
              <p className="text-[var(--text-sm)] text-[var(--color-text-muted)]">
                {readOnlyTechView
                  ? `Scheduled to present ${data.presentationOrder.ordinal} (slot ${data.presentationOrder.position} of ${data.presentationOrder.totalSlots}).`
                  : `Your team is scheduled to present ${data.presentationOrder.ordinal}.`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[var(--text-xs)] text-[var(--color-text-muted)]">
              <Badge variant="muted" className="tabular-nums">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>{`Start ${data.presentationOrder.startTime}`}</span>
              </Badge>
              <Badge variant="muted" className="tabular-nums">
                <span>{`Duration ${data.presentationOrder.grantedTimeLabel}`}</span>
              </Badge>
              {data.presentationOrder.origin ? (
                <Badge variant="muted">
                  {data.presentationOrder.origin === "purchase"
                    ? "Purchased slot"
                    : "Random draw"}
                </Badge>
              ) : null}
            </div>
          </div>
        ) : (
          <Alert variant="info">
            The presentation order has not been announced yet.
          </Alert>
        )}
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
                                className={`font-medium ${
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
                              {readOnlyTechView && m.techDetailText ? (
                                <span className="text-[var(--color-brand-cyan)]">
                                  · {m.techDetailText}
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
                            className={`font-semibold tabular-nums ${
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
                            <summary className="cursor-pointer select-none font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]">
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
                                    {readOnlyTechView && rev.techDetailText ? (
                                      <p className="text-[var(--color-text-muted)]">
                                        {rev.techDetailText}
                                      </p>
                                    ) : null}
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
            <span className="text-[var(--text-base)] font-semibold text-[var(--color-text-primary)]">
              {UI_TEXT.team.totalLabel}
            </span>
            <span className="text-[var(--text-2xl)] font-bold tabular-nums text-[var(--color-brand-cyan)]">
              {`${data.total} ${currencyShort}`}
            </span>
          </div>
        </Card>
      </div>

      {readOnlyTechView && !previewOnly ? (
        <>
          <Modal
            open={renameOpen}
            onClose={() => {
              if (!renaming) setRenameOpen(false);
            }}
            title="Rename team"
            description={`Set a display name for ${formatDefaultTeamName(data.team.number, defaultNameTemplate)}.`}
            footer={
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={renaming}
                  onClick={() => setRenameOpen(false)}
                >
                  {UI_TEXT.common.cancel}
                </Button>
                <Button
                  type="submit"
                  form={`tech-rename-form-${data.team.number}`}
                  variant="primary"
                  loading={renaming}
                >
                  {UI_TEXT.common.save}
                </Button>
              </>
            }
          >
            <form
              id={`tech-rename-form-${data.team.number}`}
              onSubmit={(e) => void handleRenameSubmit(e)}
              className="space-y-3"
            >
              <Input
                label="Team name"
                labelAddon={
                  <span
                    aria-live="polite"
                    className={`text-[var(--text-xs)] tabular-nums ${
                      renameOverLimit
                        ? "font-bold text-[var(--color-danger-border)]"
                        : "text-[var(--color-text-muted)]"
                    }`}
                  >
                    {renameCharCount}/{TEAM_NAME_MAX_LENGTH}
                  </span>
                }
                dir="auto"
                autoFocus
                placeholder="e.g. Pioneers"
                value={renameValue}
                disabled={renaming}
                onChange={(e) => {
                  setRenameValue(e.target.value);
                  if (renameError) setRenameError(null);
                }}
                hint="2–30 characters using letters, numbers, spaces, or - _ . ' & !."
              />
              {renameError ? <Alert variant="error">{renameError}</Alert> : null}
            </form>
          </Modal>

          <ConfirmDialog
            open={resetNameOpen}
            onClose={() => {
              if (!resettingName) setResetNameOpen(false);
            }}
            onConfirm={() => void handleResetNameConfirm()}
            title="Reset team name?"
            message={`Reset ${formatTeamLabel(data.team.number, data.team.name, defaultNameTemplate)} back to ${formatDefaultTeamName(data.team.number, defaultNameTemplate)}? The team stays signed in and will be asked to choose a new name.`}
            confirmLabel="Reset name"
            cancelLabel={UI_TEXT.common.cancel}
            variant="danger"
            loading={resettingName}
          />
        </>
      ) : null}
    </div>
  );
}
