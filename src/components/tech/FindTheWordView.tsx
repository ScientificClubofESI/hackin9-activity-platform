"use client";

import { useMemo, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import {
  ActivityHeader,
  ConfirmationScreen,
  TeamActivityTable,
} from "@/components/activity";
import { useOrganizer } from "@/components/tech/OrganizerContext";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Counter,
  Select,
  Switch,
  Textarea,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { computeLettersWordsCounter } from "@/lib/rules/lettersWordsCounter";
import type { LettersWordsCounterParams } from "@/lib/rules/types";

interface ActiveMovement {
  id: number;
  team_number: number;
  points: number;
  result: Record<string, unknown>;
  entered_by: string;
  created_at: string;
}

interface TeamState {
  team_number: number;
  status: string | null;
}

export interface FindTheWordProps {
  currencyShort: string;
  activity: {
    id: string;
    name: string;
    min_points: number;
    max_points: number;
    status: "open" | "finished";
    params: LettersWordsCounterParams;
  };
  teams: Array<{ number: number; name: string }>;
  initialMovements: ActiveMovement[];
  initialStates: TeamState[];
}

export function FindTheWordView({
  currencyShort,
  activity,
  teams,
  initialMovements,
  initialStates,
}: FindTheWordProps) {
  const { organizer } = useOrganizer();
  const [movements, setMovements] = useState<ActiveMovement[]>(initialMovements);
  const [teamStates, setTeamStates] = useState<TeamState[]>(initialStates);
  const [teamNumber, setTeamNumber] = useState<string>("");
  const [played, setPlayed] = useState(true);
  const [lettersCount, setLettersCount] = useState<number>(0);
  const [validWordsCount, setValidWordsCount] = useState<number>(0);
  const [wordsText, setWordsText] = useState("");
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const movementByTeam = useMemo(
    () => new Map(movements.map((m) => [m.team_number, m])),
    [movements],
  );
  const stateByTeam = useMemo(
    () => new Map(teamStates.map((s) => [s.team_number, s])),
    [teamStates],
  );

  const recordedCount = useMemo(() => {
    const recorded = new Set<number>(movements.map((m) => m.team_number));
    for (const s of teamStates) {
      if (s.status === "absent" || s.status === "scored") {
        recorded.add(s.team_number);
      }
    }
    return recorded.size;
  }, [movements, teamStates]);

  const parsedWords = useMemo(
    () =>
      wordsText
        .split(/[\n,]+/)
        .map((w) => w.trim())
        .filter(Boolean),
    [wordsText],
  );

  const preview = useMemo(() => {
    try {
      return computeLettersWordsCounter(activity.params, {
        played,
        lettersCount: Math.max(0, Math.floor(lettersCount)),
        validWordsCount: Math.max(0, Math.floor(validWordsCount)),
        words: parsedWords,
      });
    } catch {
      return null;
    }
  }, [activity.params, played, lettersCount, validWordsCount, parsedWords]);

  const selectedTeam = teams.find((t) => String(t.number) === teamNumber);
  const isFinished = activity.status === "finished";

  async function reloadActivity() {
    const res = await fetch(`/api/tech/activities/${activity.id}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const payload = (await res.json()) as {
      activeMovements: ActiveMovement[];
      teamStates: TeamState[];
    };
    setMovements(payload.activeMovements);
    setTeamStates(payload.teamStates);
  }

  function handleReview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!selectedTeam) {
      setError(UI_TEXT.tech.activities.selectTeamPlaceholder);
      return;
    }
    if (!organizer) {
      setError(UI_TEXT.tech.organizerRequired);
      return;
    }
    setConfirmStep(true);
  }

  async function handleConfirmSubmit() {
    if (!selectedTeam || !organizer) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch(`/api/tech/activities/${activity.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: selectedTeam.number,
          organizer,
          played,
          lettersCount: played ? lettersCount : 0,
          validWordsCount: played ? validWordsCount : 0,
          words: played ? parsedWords : [],
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        points?: number;
      };

      if (!res.ok) {
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }

      await reloadActivity();
      setConfirmStep(false);
      setSuccess(
        `${UI_TEXT.tech.activities.successMessage} (${payload.points ?? 0} ${currencyShort})`,
      );
      setTeamNumber("");
      setPlayed(true);
      setLettersCount(0);
      setValidWordsCount(0);
      setWordsText("");
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setSubmitting(false);
    }
  }

  const teamRows = teams.map((t) => {
    const m = movementByTeam.get(t.number);
    const st = stateByTeam.get(t.number);
    const status = m
      ? "scored"
      : st?.status === "absent"
        ? "absent"
        : "pending";
    return {
      teamNumber: t.number,
      teamName: t.name,
      status,
      points: m ? m.points : st?.status === "absent" ? 0 : null,
      enteredBy: m?.entered_by ?? null,
    };
  });

  return (
    <div className="space-y-5">
      <ActivityHeader
        name={activity.name}
        ruleType="letters_words_counter"
        params={activity.params}
        minPoints={activity.min_points}
        maxPoints={activity.max_points}
        currencyShort={currencyShort}
        status={activity.status}
        recordedCount={recordedCount}
        totalTeams={teams.length}
      />

      {!isFinished && confirmStep && selectedTeam && preview ? (
        <ConfirmationScreen
          entries={[
            {
              teamNumber: selectedTeam.number,
              teamName: selectedTeam.name,
              resultSummary: played
                ? `${lettersCount} letters, ${validWordsCount} words`
                : "Absent",
              points: preview.value,
            },
          ]}
          currencyShort={currencyShort}
          organizerName={organizer}
          submitting={submitting}
          error={error}
          onConfirm={() => void handleConfirmSubmit()}
          onBack={() => {
            setConfirmStep(false);
            setError(null);
          }}
        />
      ) : null}

      {!isFinished && !confirmStep ? (
        <Card>
          <form onSubmit={handleReview} className="space-y-4">
            {!organizer ? (
              <Alert variant="warning">{UI_TEXT.tech.organizerRequired}</Alert>
            ) : null}

            <Select
              label={UI_TEXT.tech.activities.selectTeamLabel}
              value={teamNumber}
              onChange={(e) => setTeamNumber(e.target.value)}
              required
            >
              <option value="">
                {UI_TEXT.tech.activities.selectTeamPlaceholder}
              </option>
              {teams.map((t) => {
                const alreadyScored =
                  movementByTeam.has(t.number) ||
                  stateByTeam.get(t.number)?.status === "absent";
                return (
                  <option
                    key={t.number}
                    value={String(t.number)}
                    disabled={alreadyScored}
                  >
                    {`${formatTeamLabel(t.number, t.name)}${alreadyScored ? " (Recorded)" : ""}`}
                  </option>
                );
              })}
            </Select>

            <Switch
              label={UI_TEXT.tech.activities.absentLabel}
              checked={!played}
              onChange={(isAbsent) => setPlayed(!isAbsent)}
            />

            {played ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Counter
                    label={UI_TEXT.tech.activities.lettersLabel}
                    value={lettersCount}
                    onChange={setLettersCount}
                    min={0}
                  />

                  <Counter
                    label={UI_TEXT.tech.activities.wordsLabel}
                    value={validWordsCount}
                    onChange={setValidWordsCount}
                    min={0}
                  />
                </div>

                <Textarea
                  label={UI_TEXT.tech.activities.wordsListLabel}
                  rows={2}
                  value={wordsText}
                  onChange={(e) => {
                    const next = e.target.value;
                    setWordsText(next);
                    const count = next
                      .split(/[\n,]+/)
                      .map((w) => w.trim())
                      .filter(Boolean).length;
                    if (count > 0) {
                      setValidWordsCount(count);
                    }
                  }}
                />
              </>
            ) : null}

            {preview ? (
              <div className="flex items-center justify-between rounded-[var(--radius-md)] border border-[var(--color-brand-cyan)]/40 bg-[var(--color-cyan-tint)] px-4 py-3">
                <div>
                  <p className="text-[var(--text-xs)] font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                    {UI_TEXT.tech.activities.previewTitle}
                  </p>
                  <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    {!played
                      ? "Team absent (no movement created)"
                      : `Raw: ${String(preview.detail.rawPoints)} ${currencyShort} (${String(preview.detail.clampedReason)} applied)`}
                  </p>
                </div>
                <span className="text-[var(--text-2xl)] font-bold tabular-nums text-[var(--color-brand-cyan)]">
                  {`${preview.value} ${currencyShort}`}
                </span>
              </div>
            ) : null}

            {error ? <Alert variant="error">{error}</Alert> : null}
            {success ? <Alert variant="success">{success}</Alert> : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="lg"
                disabled={!organizer}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Review & confirm</span>
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Teams Progress</CardTitle>
        </CardHeader>
        <TeamActivityTable
          readOnly={isFinished}
          rows={teamRows}
          columns={[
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
                    row.status === "scored"
                      ? "open"
                      : row.status === "absent"
                        ? "closed"
                        : "muted"
                  }
                >
                  {row.status}
                </Badge>
              ),
            },
            {
              key: "points",
              header: currencyShort,
              align: "right",
              cell: (row) => (
                <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                  {row.points !== null ? `${row.points} ${currencyShort}` : "—"}
                </span>
              ),
            },
          ]}
          renderExpandedRow={(row) => (
            <span className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
              {row.enteredBy ? `Entered by ${row.enteredBy}` : "Not recorded yet"}
            </span>
          )}
        />
      </Card>
    </div>
  );
}
