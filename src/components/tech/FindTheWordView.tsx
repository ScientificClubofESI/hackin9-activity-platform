"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  ActivityHeader,
  ActivityPointsCell,
  formatActivityCeilingNote,
  TeamActivityTable,
  type TeamActivityRowBase,
} from "@/components/activity";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import { apiFetch, markLocalMutation } from "@/lib/api/client";
import {
  Alert,
  Badge,
  Button,
  Card,
  Counter,
  Input,
  Switch,
  type TableColumn,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import {
  computeLettersWords,
  normalizeLettersWordsParams,
  type LettersWordsCounterParams,
  type WordEntryInput,
} from "@/lib/rules";
import { useRealtimeChannel } from "@/lib/supabase/realtimeClient";

interface ActiveMovement {
  id: number;
  team_number: number;
  points: number;
  result: Record<string, unknown>;
  entered_by: string;
  created_at: string;
}

interface DraftWord extends WordEntryInput {
  id: string;
}

interface TeamDraft {
  letters: number;
  words: DraftWord[];
}

interface FindTheWordRow extends TeamActivityRowBase {
  recorded: boolean;
  lettersCount: number | null;
  validWordsCount: number | null;
  points: number | null;
  computedPoints: number | null;
  ceilingCapped: boolean;
  ceilingReached: boolean;
  words: WordEntryInput[];
  detailText: string | null;
  enteredBy: string | null;
}

export interface FindTheWordProps {
  currencyShort: string;
  activity: {
    id: string;
    name: string;
    min_points: number;
    max_points: number;
    status: "open";
    params: LettersWordsCounterParams;
  };
  teams: Array<{ number: number; name: string }>;
  initialMovements: ActiveMovement[];
  initialError?: string | null;
  earnedCeiling?: number | null;
  previewOnly?: boolean;
}

function parseSavedWords(rawWords: unknown): WordEntryInput[] {
  if (!Array.isArray(rawWords)) return [];
  return rawWords
    .map((item) => {
      if (typeof item === "string") {
        return { text: item.trim(), valid: true };
      }
      if (item && typeof item === "object") {
        const record = item as { text?: unknown; valid?: unknown };
        if (typeof record.text === "string") {
          return {
            text: record.text.trim(),
            valid: typeof record.valid === "boolean" ? record.valid : true,
          };
        }
      }
      return null;
    })
    .filter((w): w is WordEntryInput => w !== null && w.text.length > 0);
}

let wordKeyCounter = 0;
function nextWordKey(): string {
  wordKeyCounter += 1;
  return `w-${wordKeyCounter}`;
}

export function FindTheWordView({
  currencyShort,
  activity: initialActivity,
  teams: initialTeams,
  initialMovements,
  initialError = null,
  earnedCeiling: initialEarnedCeiling = null,
  previewOnly = false,
}: FindTheWordProps) {
  const { organizer } = useOrganizer();
  const [activity, setActivity] = useState(() => ({
    ...initialActivity,
    params: normalizeLettersWordsParams(initialActivity.params),
  }));
  const [teams, setTeams] = useState<Array<{ number: number; name: string }>>(
    initialTeams,
  );
  const [movements, setMovements] = useState<ActiveMovement[]>(
    initialMovements ?? [],
  );
  const [earnedCeiling, setEarnedCeiling] = useState<number | null>(
    initialEarnedCeiling,
  );
  const [draftsByTeam, setDraftsByTeam] = useState<Record<number, TeamDraft>>({});
  const [savingTeam, setSavingTeam] = useState<number | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [success, setSuccess] = useState<string | null>(null);

  const ceilingNote = formatActivityCeilingNote(earnedCeiling, currencyShort);
  const effectiveOrganizer = previewOnly
    ? organizer || "Organizer Preview"
    : organizer;

  const refresh = useCallback(
    async (options?: { reportError?: boolean }) => {
      if (previewOnly) return;
      const reportError = Boolean(options?.reportError);
      try {
        const res = reportError
          ? await apiFetch(`/api/tech/activities/${activity.id}`, {
              cache: "no-store",
            })
          : await fetch(`/api/tech/activities/${activity.id}`, {
              cache: "no-store",
            });
        if (!res.ok) {
          if (reportError) {
            setError(UI_TEXT.common.unexpectedError);
          }
          return;
        }
        const payload = (await res.json()) as {
          activity?: {
            id: string;
            name: string;
            min_points: number;
            max_points: number;
            status: "open" | "finished";
            params: LettersWordsCounterParams;
          };
          teams?: Array<{ number: number; name: string }>;
          activeMovements?: ActiveMovement[];
          earnedCeiling?: number | null;
        };
        if (payload.activity) {
          setActivity({
            ...payload.activity,
            status: "open",
            params: normalizeLettersWordsParams(payload.activity.params),
          });
        }
        if (Array.isArray(payload.teams)) {
          setTeams(payload.teams);
        }
        if (Array.isArray(payload.activeMovements)) {
          setMovements(payload.activeMovements);
        }
        if (payload.earnedCeiling !== undefined) {
          setEarnedCeiling(payload.earnedCeiling);
        }
        if (reportError) {
          setError(null);
        }
      } catch {
        if (reportError) {
          setError(UI_TEXT.common.unexpectedError);
        }
      }
    },
    [activity.id, previewOnly],
  );

  async function handleRetry() {
    if (retrying || previewOnly) return;
    setRetrying(true);
    try {
      await refresh({ reportError: true });
    } finally {
      setRetrying(false);
    }
  }

  useRealtimeChannel({
    enabled: !previewOnly,
    events: ["activity_state_updated", "ranking_updated"],
    onEvent: (_event, payload) => {
      const activityId =
        typeof payload.activityId === "string" ? payload.activityId : undefined;
      if (!activityId || activityId === activity.id) {
        void refresh();
      }
    },
    onSync: () => {
      void refresh();
    },
  });

  const movementByTeam = useMemo(
    () => new Map(movements.map((m) => [m.team_number, m])),
    [movements],
  );

  const recordedCount = movementByTeam.size;

  const rows: FindTheWordRow[] = useMemo(
    () =>
      teams.map((t) => {
        const m = movementByTeam.get(t.number);
        if (!m) {
          return {
            teamNumber: t.number,
            teamName: t.name,
            recorded: false,
            lettersCount: null,
            validWordsCount: null,
            points: null,
            computedPoints: null,
            ceilingCapped: false,
            ceilingReached: false,
            words: [],
            detailText: null,
            enteredBy: null,
          };
        }
        const resObj = m.result ?? {};
        const lettersCount =
          typeof resObj.lettersCount === "number" ? resObj.lettersCount : null;
        const validWordsCount =
          typeof resObj.validWordsCount === "number"
            ? resObj.validWordsCount
            : null;
        const words = parseSavedWords(resObj.words);
        const detailText =
          typeof resObj.detailText === "string" ? resObj.detailText : null;
        const computedPoints =
          typeof resObj.computedPoints === "number"
            ? resObj.computedPoints
            : m.points;
        const ceilingCapped = Boolean(resObj.ceilingCapped);
        const ceilingReached = ceilingCapped && m.points === 0;

        return {
          teamNumber: t.number,
          teamName: t.name,
          recorded: true,
          lettersCount,
          validWordsCount,
          points: m.points,
          computedPoints,
          ceilingCapped,
          ceilingReached,
          words,
          detailText,
          enteredBy: m.entered_by,
        };
      }),
    [movementByTeam, teams],
  );

  function getDraft(teamNumber: number): TeamDraft {
    return draftsByTeam[teamNumber] ?? { letters: 0, words: [] };
  }

  function updateDraft(
    teamNumber: number,
    updater: (prev: TeamDraft) => TeamDraft,
  ) {
    setDraftsByTeam((prev) => {
      const current = prev[teamNumber] ?? { letters: 0, words: [] };
      return {
        ...prev,
        [teamNumber]: updater(current),
      };
    });
  }

  async function handleSaveTeam(row: FindTheWordRow) {
    if (row.recorded) return;

    const draft = getDraft(row.teamNumber);
    const cleanedWords = draft.words
      .map((w) => ({ text: w.text.trim(), valid: w.valid }))
      .filter((w) => w.text.length > 0);
    const computed = computeLettersWords(activity.params, {
      letters: draft.letters,
      words: cleanedWords,
    });

    if (previewOnly) {
      setError(null);
      setMovements((prev) => [
        ...prev,
        {
          id: Date.now(),
          team_number: row.teamNumber,
          points: computed.points,
          result: {
            played: true,
            lettersCount: computed.lettersCount,
            validWordsCount: computed.validWordsCount,
            words: cleanedWords,
            detailText: computed.detailText,
          },
          entered_by: effectiveOrganizer,
          created_at: new Date().toISOString(),
        },
      ]);
      setSuccess(
        `Saved ${formatTeamLabel(row.teamNumber, row.teamName)} (+${computed.points} ${currencyShort}).`,
      );
      return;
    }

    if (!organizer.trim()) {
      setError(UI_TEXT.tech.organizerRequired);
      return;
    }

    setError(null);
    setSuccess(null);
    setSavingTeam(row.teamNumber);

    try {
      markLocalMutation(`activity:${activity.id}`);
      const res = await apiFetch(`/api/tech/activities/${activity.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: row.teamNumber,
          organizer,
          lettersCount: draft.letters,
          words: cleanedWords,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        points?: number;
      };
      if (!res.ok) {
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        await refresh();
        return;
      }

      await refresh();
      setSuccess(
        `Saved ${formatTeamLabel(row.teamNumber, row.teamName)} (+${payload.points ?? computed.points} ${currencyShort}).`,
      );
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setSavingTeam(null);
    }
  }

  const columns: TableColumn<FindTheWordRow>[] = [
    {
      key: "team",
      header: "Team",
      cell: (row) => (
        <span className="font-medium text-[var(--color-text-primary)]">
          {formatTeamLabel(row.teamNumber, row.teamName)}
        </span>
      ),
    },
    {
      key: "letters",
      header: "Letters",
      cell: (row) => (
        <span className="tabular-nums text-[var(--color-text-primary)]">
          {row.lettersCount !== null ? row.lettersCount : "—"}
        </span>
      ),
    },
    {
      key: "validWords",
      header: "Valid words",
      cell: (row) => (
        <span className="tabular-nums text-[var(--color-text-primary)]">
          {row.validWordsCount !== null ? row.validWordsCount : "—"}
        </span>
      ),
    },
    {
      key: "points",
      header: "Points",
      cell: (row) =>
        row.points !== null ? (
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
          <span className="text-[var(--color-text-muted)]">—</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      align: "right",
      cell: (row) => (
        <Badge variant={row.recorded ? "open" : "muted"}>
          {row.recorded ? "Recorded" : "To enter"}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <ActivityHeader
        name={activity.name}
        ruleType="letters_words_counter"
        params={activity.params}
        minPoints={activity.min_points}
        maxPoints={activity.max_points}
        currencyShort={currencyShort}
        status="open"
        recordedCount={recordedCount}
        totalTeams={teams.length}
        action={
          previewOnly ? undefined : (
            <Link
              href="/tech/activities"
              className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{UI_TEXT.common.back}</span>
            </Link>
          )
        }
      />

      <Alert variant="info">
        <div className="space-y-1">
          <p>{UI_TEXT.tech.activities.findTheWordLiveNote}</p>
          {ceilingNote ? <p>{ceilingNote}</p> : null}
        </div>
      </Alert>

      {!previewOnly && !organizer.trim() ? (
        <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
      ) : null}

      {error ? (
        <Alert variant="error">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            {!previewOnly ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={retrying}
                onClick={() => void handleRetry()}
              >
                Retry
              </Button>
            ) : null}
          </div>
        </Alert>
      ) : null}
      {success ? <Alert variant="success">{success}</Alert> : null}

      <Card>
        <TeamActivityTable<FindTheWordRow>
          rows={rows}
          columns={columns}
          caption={`${activity.name} scoring table`}
          renderExpandedRow={(row) => {
            if (row.recorded) {
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-[var(--color-text-primary)]">
                        Recorded entry
                      </p>
                      <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                        {`${row.detailText ?? `${row.lettersCount ?? 0} letters, ${row.validWordsCount ?? 0} valid words`} · Entered by ${row.enteredBy ?? "—"}`}
                      </p>
                    </div>
                    {row.points !== null ? (
                      <Badge variant="open" className="tabular-nums">
                        {`+${row.points} ${currencyShort}`}
                      </Badge>
                    ) : null}
                  </div>

                  {row.words.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {row.words.map((w, idx) => (
                        <Badge
                          key={`${w.text}-${idx}`}
                          variant={w.valid ? "open" : "closed"}
                        >
                          {`${w.text} (${w.valid ? "Valid" : "Invalid"})`}
                        </Badge>
                      ))}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border-dark)] pt-2.5">
                    <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                      Recorded teams can only be modified through Corrections.
                    </span>
                    {!previewOnly ? (
                      <Link
                        href="/tech/corrections"
                        className="inline-flex min-h-9 items-center rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-3 py-1.5 text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
                      >
                        Open Corrections
                      </Link>
                    ) : null}
                  </div>
                </div>
              );
            }

            const draft = getDraft(row.teamNumber);
            const computed = computeLettersWords(activity.params, {
              letters: draft.letters,
              words: draft.words,
            });
            const isSavingThisTeam = savingTeam === row.teamNumber;

            return (
              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Counter
                    label="Letters found"
                    value={draft.letters}
                    min={0}
                    disabled={isSavingThisTeam}
                    onChange={(nextLetters) =>
                      updateDraft(row.teamNumber, (prev) => ({
                        ...prev,
                        letters: nextLetters,
                      }))
                    }
                  />

                  <div className="flex flex-col justify-between rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] p-3.5">
                    <span className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                      Live calculation
                    </span>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[var(--text-sm)] font-medium text-[var(--color-text-primary)]">
                        {computed.detailText}
                      </span>
                      <Badge variant="open" className="tabular-nums">
                        {`+${computed.points} ${currencyShort}`}
                      </Badge>
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[var(--text-xs)] font-medium uppercase tracking-[var(--tracking-label)] text-[var(--color-text-muted)]">
                      Words submitted
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={isSavingThisTeam}
                      onClick={() =>
                        updateDraft(row.teamNumber, (prev) => ({
                          ...prev,
                          words: [
                            ...prev.words,
                            { id: nextWordKey(), text: "", valid: true },
                          ],
                        }))
                      }
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Add word</span>
                    </Button>
                  </div>

                  {draft.words.length === 0 ? (
                    <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                      No words added yet. Click &quot;Add word&quot; to record words
                      formed from the team&apos;s letters.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {draft.words.map((word, index) => (
                        <div
                          key={word.id}
                          className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] p-3 sm:flex-row sm:items-center"
                        >
                          <div className="flex-1">
                            <Input
                              label={`Word ${index + 1}`}
                              placeholder="Enter word..."
                              value={word.text}
                              disabled={isSavingThisTeam}
                              onChange={(e) =>
                                updateDraft(row.teamNumber, (prev) => ({
                                  ...prev,
                                  words: prev.words.map((item) =>
                                    item.id === word.id
                                      ? { ...item, text: e.target.value }
                                      : item,
                                  ),
                                }))
                              }
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 sm:pt-5">
                            <Switch
                              label={word.valid ? "Valid" : "Invalid"}
                              checked={word.valid}
                              disabled={isSavingThisTeam}
                              onChange={(nextValid) =>
                                updateDraft(row.teamNumber, (prev) => ({
                                  ...prev,
                                  words: prev.words.map((item) =>
                                    item.id === word.id
                                      ? { ...item, valid: nextValid }
                                      : item,
                                  ),
                                }))
                              }
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="md"
                              aria-label={`Remove word ${index + 1}`}
                              disabled={isSavingThisTeam}
                              onClick={() =>
                                updateDraft(row.teamNumber, (prev) => ({
                                  ...prev,
                                  words: prev.words.filter(
                                    (item) => item.id !== word.id,
                                  ),
                                }))
                              }
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[var(--color-border-dark)] pt-3">
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    loading={isSavingThisTeam}
                    loadingText="Saving..."
                    disabled={!previewOnly && !organizer.trim()}
                    onClick={() => void handleSaveTeam(row)}
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    <span>{`Save (${computed.points} ${currencyShort})`}</span>
                  </Button>
                </div>
              </div>
            );
          }}
        />
      </Card>
    </div>
  );
}
