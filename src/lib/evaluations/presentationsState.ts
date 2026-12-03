import { formatTeamLabel } from "@/lib/formatters";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError } from "@/lib/movements/errors";
import { formatSlotStartTime } from "@/lib/purchases/formatters";
import { formatGrantedTime } from "./validation";

export type PresentationStatus = "upcoming" | "current" | "finished";

export interface PresentationRow {
  position: number;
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
      .filter(
        (
          s,
        ): s is { number: number; start_time: string; team_number: number } =>
          s.team_number !== null,
      )
      .map((s) => [s.team_number, s]),
  );
  const presByTeam = new Map(presRes.rows.map((p) => [p.team_number, p]));
  const countByTeam = new Map(
    countsRes.rows.map((c) => [c.team_number, c.eval_count]),
  );

  const combined = teamsRes.rows.map((team) => {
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
      status: pres?.status ?? ("upcoming" as PresentationStatus),
      windowOpen: pres?.window_open ?? false,
      openedAt: pres?.opened_at ?? null,
      closedAt: pres?.closed_at ?? null,
      evaluationCount: countByTeam.get(team.number) ?? 0,
    };
  });

  // Sort by slot start_time ascending; teams without a slot go last ordered by team number.
  combined.sort((a, b) => {
    if (a.slotStartTime && b.slotStartTime) {
      const cmp = a.slotStartTime.localeCompare(b.slotStartTime);
      if (cmp !== 0) return cmp;
      return (a.slotNumber ?? 0) - (b.slotNumber ?? 0);
    }
    if (a.slotStartTime && !b.slotStartTime) return -1;
    if (!a.slotStartTime && b.slotStartTime) return 1;
    return a.teamNumber - b.teamNumber;
  });

  return combined.map((row, idx) => ({
    position: idx + 1,
    ...row,
  }));
}

async function assertTeamExists(
  tx: TxClient,
  teamNumber: number,
): Promise<{ number: number; name: string }> {
  const res = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 LIMIT 1`,
    [teamNumber],
  );
  if (!res.rows[0]) {
    throw new MovementError("NOT_FOUND", 404, `Team ${teamNumber} not found.`);
  }
  return res.rows[0];
}

async function formatTeamNumberLabel(
  tx: TxClient,
  teamNumber: number,
): Promise<string> {
  const res = await tx.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams WHERE number = $1 LIMIT 1`,
    [teamNumber],
  );
  return res.rows[0]
    ? formatTeamLabel(res.rows[0].number, res.rows[0].name)
    : `Team ${teamNumber}`;
}

async function assertNoOtherCurrentTeam(
  tx: TxClient,
  excludeTeamNumber?: number,
): Promise<void> {
  const activeRes =
    excludeTeamNumber !== undefined
      ? await tx.query<{ team_number: number }>(
          `SELECT team_number
           FROM presentations
           WHERE status = 'current' AND team_number <> $1
           LIMIT 1
           FOR UPDATE`,
          [excludeTeamNumber],
        )
      : await tx.query<{ team_number: number }>(
          `SELECT team_number
           FROM presentations
           WHERE status = 'current'
           LIMIT 1
           FOR UPDATE`,
        );

  if (activeRes.rows[0]) {
    const activeLabel = await formatTeamNumberLabel(
      tx,
      activeRes.rows[0].team_number,
    );
    throw new MovementError(
      "VALIDATION",
      409,
      `${activeLabel} is currently presenting. Finish it before starting another team.`,
    );
  }
}

/**
 * Starts a team's presentation and automatically opens its evaluation window
 * in one transaction (`status = 'current', window_open = true, opened_at = now(), closed_at = NULL`).
 */
export async function startPresentationInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  await assertTeamExists(tx, teamNumber);
  await assertNoOtherCurrentTeam(tx, teamNumber);

  const selfRes = await tx.query<{ status: PresentationStatus }>(
    `SELECT status FROM presentations WHERE team_number = $1 FOR UPDATE`,
    [teamNumber],
  );
  const currentStatus = selfRes.rows[0]?.status ?? "upcoming";
  if (currentStatus === "current") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${teamNumber} is already presenting.`,
    );
  }
  if (currentStatus === "finished") {
    throw new MovementError(
      "VALIDATION",
      409,
      `Team ${teamNumber}'s presentation is finished. Use Reopen instead.`,
    );
  }

  await tx.query(
    `INSERT INTO presentations (team_number, status, window_open, opened_at, closed_at)
     VALUES ($1, 'current', true, now(), NULL)
     ON CONFLICT (team_number) DO UPDATE
       SET status = 'current',
           window_open = true,
           opened_at = now(),
           closed_at = NULL`,
    [teamNumber],
  );
}

/**
 * Starts the next 'upcoming' team in slot presentation order once the order draw is complete.
 */
export async function startNextPresentationInTx(
  tx: TxClient,
  baseMinutes: number,
): Promise<number> {
  await assertNoOtherCurrentTeam(tx);

  const freeSlotsRes = await tx.query<{ number: number }>(
    `SELECT number FROM slots WHERE team_number IS NULL`,
  );
  if (freeSlotsRes.rows.length > 0) {
    throw new MovementError(
      "VALIDATION",
      409,
      "Complete the presentation order wheel first, or start a specific team manually.",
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

  await startPresentationInTx(tx, nextUpcoming.teamNumber);
  return nextUpcoming.teamNumber;
}

/**
 * Finishes the active presentation and automatically closes its evaluation window.
 */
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
      `Team ${teamNumber} must be currently presenting to finish.`,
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

/**
 * Reverts a mistakenly started presentation back to 'upcoming' with window closed,
 * allowed only when zero evaluations have been received for that team.
 */
export async function cancelStartInTx(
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
      `Team ${teamNumber} is not currently presenting.`,
    );
  }

  const countRes = await tx.query<{ eval_count: number }>(
    `SELECT COUNT(*)::integer AS eval_count
     FROM evaluations
     WHERE team_number = $1`,
    [teamNumber],
  );
  if ((countRes.rows[0]?.eval_count ?? 0) > 0) {
    throw new MovementError(
      "VALIDATION",
      409,
      "Evaluations were already received for this team, use Finish instead.",
    );
  }

  await tx.query(
    `UPDATE presentations
     SET status = 'upcoming',
         window_open = false,
         opened_at = NULL,
         closed_at = NULL
     WHERE team_number = $1 AND status = 'current'`,
    [teamNumber],
  );
}

/**
 * Reopens a finished presentation when no other team is presenting,
 * reopening its evaluation window and preserving its original opened_at timestamp.
 */
export async function reopenPresentationInTx(
  tx: TxClient,
  teamNumber: number,
): Promise<void> {
  await assertTeamExists(tx, teamNumber);
  await assertNoOtherCurrentTeam(tx, teamNumber);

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
      "Only finished presentations can be reopened.",
    );
  }

  await tx.query(
    `UPDATE presentations
     SET status = 'current',
         window_open = true,
         opened_at = COALESCE(opened_at, now()),
         closed_at = NULL
     WHERE team_number = $1 AND status = 'finished'`,
    [teamNumber],
  );
}
