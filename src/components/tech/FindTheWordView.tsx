"use client";

import { useMemo, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Select,
  Textarea,
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";
import {
  computeLettersWordsCounter,
} from "@/lib/rules/lettersWordsCounter";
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
    status: string;
    params: LettersWordsCounterParams;
  };
  teams: Array<{ number: number; name: string }>;
  organizers: Array<{ id: number; name: string }>;
  initialMovements: ActiveMovement[];
  initialStates: TeamState[];
}

export function FindTheWordView({
  currencyShort,
  activity,
  teams,
  organizers,
  initialMovements,
  initialStates,
}: FindTheWordProps) {
  const [movements, setMovements] = useState<ActiveMovement[]>(initialMovements);
  const [teamStates, setTeamStates] = useState<TeamState[]>(initialStates);
  const [teamNumber, setTeamNumber] = useState<string>("");
  const [organizerName, setOrganizerName] = useState<string>(
    organizers[0]?.name ?? "",
  );
  const [played, setPlayed] = useState(true);
  const [lettersCount, setLettersCount] = useState<number>(0);
  const [validWordsCount, setValidWordsCount] = useState<number>(0);
  const [wordsText, setWordsText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const scoredTeamNumbers = useMemo(
    () => new Set(movements.map((m) => m.team_number)),
    [movements],
  );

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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const parsedTeam = Number(teamNumber);
    if (!Number.isInteger(parsedTeam) || parsedTeam <= 0) {
      setError(UI_TEXT.tech.activities.selectTeamPlaceholder);
      return;
    }
    if (!organizerName) {
      setError(UI_TEXT.tech.activities.selectOrganizerPlaceholder);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/tech/activities/${activity.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: parsedTeam,
          organizerName,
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

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{activity.name}</CardTitle>
            <Badge variant="cyan">
              {`${activity.min_points}–${activity.max_points} ${currencyShort}`}
            </Badge>
          </div>
          <CardDescription>
            {`${UI_TEXT.tech.activities.scaleTitle}: ${activity.params.points_per_letter} ${currencyShort}/letter + ${activity.params.points_per_word} ${currencyShort}/word · Floor ${activity.params.floor_points} ${currencyShort} (played) · Cap ${activity.params.cap_points} ${currencyShort} · Absent ${activity.params.absence_points} ${currencyShort}`}
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label={UI_TEXT.tech.activities.selectTeamLabel}
              value={teamNumber}
              onChange={(e) => setTeamNumber(e.target.value)}
              required
            >
              <option value="">{UI_TEXT.tech.activities.selectTeamPlaceholder}</option>
              {teams.map((t) => {
                const alreadyScored = scoredTeamNumbers.has(t.number);
                return (
                  <option
                    key={t.number}
                    value={String(t.number)}
                    disabled={alreadyScored}
                  >
                    {`${t.number}. ${t.name}${alreadyScored ? " (Recorded)" : ""}`}
                  </option>
                );
              })}
            </Select>

            <Select
              label={UI_TEXT.tech.activities.selectOrganizerLabel}
              value={organizerName}
              onChange={(e) => setOrganizerName(e.target.value)}
              required
            >
              <option value="">
                {UI_TEXT.tech.activities.selectOrganizerPlaceholder}
              </option>
              {organizers.map((org) => (
                <option key={org.id} value={org.name}>
                  {org.name}
                </option>
              ))}
            </Select>
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[var(--radius-control)] border border-[var(--color-border-dark)] bg-[var(--color-background)] px-3.5 py-2 text-sm">
            <input
              type="checkbox"
              checked={!played}
              onChange={(e) => setPlayed(!e.target.checked)}
              className="h-4 w-4 accent-[var(--color-brand-cyan)]"
            />
            <span>{UI_TEXT.tech.activities.absentLabel}</span>
          </label>

          {played ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label={UI_TEXT.tech.activities.lettersLabel}
                  type="number"
                  min={0}
                  step={1}
                  value={lettersCount}
                  onChange={(e) =>
                    setLettersCount(Math.max(0, Number(e.target.value) || 0))
                  }
                  required
                />

                <Input
                  label={UI_TEXT.tech.activities.wordsLabel}
                  type="number"
                  min={0}
                  step={1}
                  value={validWordsCount}
                  onChange={(e) =>
                    setValidWordsCount(Math.max(0, Number(e.target.value) || 0))
                  }
                  required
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
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                  {UI_TEXT.tech.activities.previewTitle}
                </p>
                <p className="text-xs text-[var(--color-text-muted)]">
                  {!played
                    ? "Team absent (no movement created)"
                    : `Raw: ${String(preview.detail.rawPoints)} ${currencyShort} (${String(preview.detail.clampedReason)} applied)`}
                </p>
              </div>
              <span className="text-2xl font-bold text-[var(--color-brand-cyan)]">
                {`${preview.value} ${currencyShort}`}
              </span>
            </div>
          ) : null}

          {error ? <Alert variant="error">{error}</Alert> : null}
          {success ? <Alert variant="success">{success}</Alert> : null}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" size="lg" loading={submitting}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? UI_TEXT.tech.activities.submitting
                  : UI_TEXT.tech.activities.confirmSubmit}
              </span>
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Recorded Entries ({movements.length})</CardTitle>
        </CardHeader>
        {movements.length === 0 && teamStates.length === 0 ? (
          <p className="text-sm text-[var(--color-text-muted)]">
            {UI_TEXT.common.noData}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--color-border-dark)] text-sm">
            {movements.map((m) => {
              const team = teams.find((t) => t.number === m.team_number);
              return (
                <li
                  key={m.id}
                  className="flex items-center justify-between gap-3 py-2.5"
                >
                  <div>
                    <span className="font-bold text-[var(--color-text-primary)]">
                      {team ? `${team.number}. ${team.name}` : `Team ${m.team_number}`}
                    </span>
                    <span className="ml-2 text-xs text-[var(--color-text-muted)]">
                      by {m.entered_by}
                    </span>
                  </div>
                  <Badge variant="cyan">{`+${m.points} ${currencyShort}`}</Badge>
                </li>
              );
            })}
            {teamStates
              .filter((s) => s.status === "absent" && !scoredTeamNumbers.has(s.team_number))
              .map((s) => {
                const team = teams.find((t) => t.number === s.team_number);
                return (
                  <li
                    key={`absent-${s.team_number}`}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <span className="font-bold text-[var(--color-text-muted)]">
                      {team ? `${team.number}. ${team.name}` : `Team ${s.team_number}`}
                    </span>
                    <Badge variant="muted">Absent (0 {currencyShort})</Badge>
                  </li>
                );
              })}
          </ul>
        )}
      </Card>
    </div>
  );
}
