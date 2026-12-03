import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { formatSlotStartTime } from "@/lib/purchases/formatters";
import { formatGrantedTime } from "./validation";

export type PresentationStatus = "upcoming" | "current" | "finished";

export interface PresentationRow {
  teamNumber: number;
  teamName: string;
  slotNumber: number | null;
  slotStartTime: string | null;
  slotLabel: string;
  extraSeconds: number;
  grantedTimeLabel: string;
  status: PresentationStatus;
  windowOpen: boolean;
  openedAt: string | null;
  closedAt: string | null;
  evaluationCount: number;
}

export async function loadPresentationsOverviewInTx(
  tx: TxClient,
  baseMinutes: number,
): Promise<PresentationRow[]> {
  const [teamsRes, slotsRes, presRes, countsRes] = await Promise.all([
    tx.query<{ number: number; name: string }>(
      `SELECT number, name FROM teams ORDER BY number ASC`,
    ),
    tx.query<{
      number: number;
      start_time: string;
      team_number: number | null;
    }>(
      `SELECT number, to_char(start_time, 'HH24:MI') AS start_time, team_number
       FROM slots
       WHERE team_number IS NOT NULL
       ORDER BY start_time ASC, number ASC`,
    ),
    tx.query<{
      team_number: number;
      status: PresentationStatus;
      window_open: boolean;
      extra_seconds: number;
      opened_at: string | null;
      closed_at: string | null;
    }>(
      `SELECT team_number, status, window_open, extra_seconds, opened_at, closed_at
       FROM presentations`,
    ),
    tx.query<{ team_number: number; eval_count: number }>(
      `SELECT team_number, COUNT(*)::integer AS eval_count
       FROM evaluations
       GROUP BY team_number`,
    ),
  ]);

  const slotByTeam = new Map(
    slotsRes.rows
      .filter((s): s is { number: number; start_time: string; team_number: number } => s.team_number !== null)
      .map((s) => [s.team_number, s]),
  );
  const presByTeam = new Map(presRes.rows.map((p) => [p.team_number, p]));
  const countByTeam = new Map(
    countsRes.rows.map((c) => [c.team_number, c.eval_count]),
  );

  const combined: PresentationRow[] = teamsRes.rows.map((team) => {
    const slot = slotByTeam.get(team.number);
    const pres = presByTeam.get(team.number);
    const startTime = slot ? formatSlotStartTime(slot.start_time) : null;
    const extraSeconds = pres?.extra_seconds ?? 0;

    return {
      teamNumber: team.number,
      teamName: team.name,
      slotNumber: slot?.number ?? null,
      slotStartTime: startTime,
      slotLabel: startTime ?? "No slot",
      extraSeconds,
      grantedTimeLabel: formatGrantedTime(baseMinutes, extraSeconds),
      status: pres?.status ?? "upcoming",
      windowOpen: pres?.window_open ?? false,
      openedAt: pres?.opened_at ?? null,
      closedAt: pres?.closed_at ?? null,
      evaluationCount: countByTeam.get(team.number) ?? 0,
    };
  });

  // Sort by slot start_time ascending; teams without a slot go last ordered by team number.
  return combined.sort((a, b) => {
    if (a.slotStartTime && b.slotStartTime) {
      const cmp = a.slotStartTime.localeCompare(b.slotStartTime);
      if (cmp !== 0) return cmp;
      return (a.slotNumber ?? 0) - (b.slotNumber ?? 0);
    }
    if (a.slotStartTime && !b.slotStartTime) return -1;
    if (!a.slotStartTime && b.slotStartTime) return 1;
    return a.teamNumber - b.teamNumber;
  });
}

async function assertTeamExists(tx: TxClient, teamNumber: number): Promise<void> {
  const res = await tx.query<{ number: number }>(
    `SELECT number FROM teams WHERE number = $1 LIMIT 1`,
    [teamNumber],
  );
  if (!res.rows[0]) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }
}

export async function setCurrentPresentationInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  await assertTeamExists(tx, teamNumber);

  const activeOther = await tx.query<{ team_number: number }>(
    `SELECT team_number
     FROM presentations
     WHERE status = 'current' AND team_number <> $1
     LIMIT 1
     FOR UPDATE`,
    [teamNumber],
  );
  if (activeOther.rows[0]) {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${activeOther.rows[0].team_number} is currently presenting. Finish it before setting another team as current.`,
    );
  }

  const selfRes = await tx.query<{ status: PresentationStatus }>(
    `SELECT status FROM presentations WHERE team_number = $1 FOR UPDATE`,
    [teamNumber],
  );
  if (selfRes.rows[0]?.status === "finished") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${teamNumber}'s presentation is finished. Use Reopen to set it as current again.`,
    );
  }
  if (selfRes.rows[0]?.status === "current") {
    return;
  }

  await tx.query(
    `INSERT INTO presentations (team_number, status, window_open)
     VALUES ($1, 'current', false)
     ON CONFLICT (team_number) DO UPDATE
       SET status = 'current',
           window_open = false`,
    [teamNumber],
  );
}

/**
 * Selects the next 'upcoming' team according to slot presentation order and
 * marks it as 'current'. Refuses if any team is already presenting.
 */
export async function setNextPresentationInTx(
  tx: TxClient,
  baseMinutes: number,
): Promise<number> {
  const activeRes = await tx.query<{ team_number: number }>(
    `SELECT team_number
     FROM presentations
     WHERE status = 'current'
     LIMIT 1
     FOR UPDATE`,
  );
  if (activeRes.rows[0]) {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${activeRes.rows[0].team_number} is currently presenting. Finish it before advancing to the next team.`,
    );
  }

  const ordered = await loadPresentationsOverviewInTx(tx, baseMinutes);
  const nextUpcoming = ordered.find((row) => row.status === "upcoming");
  if (!nextUpcoming) {
    throw new MovementError(
      "NOT_FOUND",
      404,
      "No upcoming teams remain in the presentation order.",
    );
  }

  await setCurrentPresentationInTx(tx, nextUpcoming.teamNumber);
  return nextUpcoming.teamNumber;
}

export async function openEvaluationWindowInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  const selfRes = await tx.query<{
    status: PresentationStatus;
    window_open: boolean;
  }>(
    `SELECT status, window_open
     FROM presentations
     WHERE team_number = $1
     FOR UPDATE`,
    [teamNumber],
  );
  const row = selfRes.rows[0];
  if (!row || row.status !== "current") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${teamNumber} must be marked as Current before opening its evaluation window.`,
    );
  }
  if (row.window_open) {
    return;
  }

  await tx.query(
    `UPDATE presentations
     SET window_open = true,
         opened_at = COALESCE(opened_at, now())
     WHERE team_number = $1 AND status = 'current'`,
    [teamNumber],
  );
}

export async function closeEvaluationWindowInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  const selfRes = await tx.query<{
    status: PresentationStatus;
    window_open: boolean;
  }>(
    `SELECT status, window_open
     FROM presentations
     WHERE team_number = $1
     FOR UPDATE`,
    [teamNumber],
  );
  const row = selfRes.rows[0];
  if (!row || row.status !== "current") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${teamNumber} is not currently presenting.`,
    );
  }

  await tx.query(
    `UPDATE presentations
     SET window_open = false
     WHERE team_number = $1 AND status = 'current'`,
    [teamNumber],
  );
}

export async function finishPresentationInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  const selfRes = await tx.query<{ status: PresentationStatus }>(
    `SELECT status
     FROM presentations
     WHERE team_number = $1
     FOR UPDATE`,
    [teamNumber],
  );
  const row = selfRes.rows[0];
  if (!row || row.status !== "current") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${teamNumber} must be Current to finish its presentation.`,
    );
  }

  await tx.query(
    `UPDATE presentations
     SET status = 'finished',
         window_open = false,
         closed_at = now()
     WHERE team_number = $1 AND status = 'current'`,
    [teamNumber],
  );
}

export async function reopenPresentationInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  await assertTeamExists(tx, teamNumber);

  const activeCurrent = await tx.query<{ team_number: number }>(
    `SELECT team_number
     FROM presentations
     WHERE status = 'current'
     LIMIT 1
     FOR UPDATE`,
  );
  if (activeCurrent.rows[0]) {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${activeCurrent.rows[0].team_number} is currently presenting. Finish it before reopening another team.`,
    );
  }

  const selfRes = await tx.query<{ status: PresentationStatus }>(
    `SELECT status
     FROM presentations
     WHERE team_number = $1
     FOR UPDATE`,
    [teamNumber],
  );
  if (selfRes.rows[0]?.status !== "finished") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Only finished presentations can be reopened.`,
    );
  }

  await tx.query(
    `UPDATE presentations
     SET status = 'current',
         window_open = false,
         closed_at = NULL
     WHERE team_number = $1 AND status = 'finished'`,
    [teamNumber],
  );
}
