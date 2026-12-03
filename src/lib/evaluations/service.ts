import "server-only";
import { getConfig } from "@/lib/config/loader";
import { withPgTransaction } from "@/lib/db/pg";
import { MovementError, mapPgError } from "@/lib/movements";
import { cryptoShuffle } from "@/lib/purchases/purchasesState";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  closeEvaluationWindowInTx,
  finishPresentationInTx,
  loadPresentationsOverviewInTx,
  openEvaluationWindowInTx,
  reopenPresentationInTx,
  setCurrentPresentationInTx,
  setNextPresentationInTx,
  type PresentationRow,
} from "./presentationsState";
import {
  loadWheelSnapshotInTx,
  type WheelSnapshot,
} from "@/lib/wheel/wheelState";
import {
  computeTeamEvaluationStats,
  type EvaluationClientConfig,
  type TeamEvaluationStats,
} from "./validation";
import type { ExportableEvaluationRow } from "./exportFormatters";

export type PresentationActionType =
  | "set_current"
  | "next_team"
  | "open_window"
  | "close_window"
  | "finish"
  | "reopen";

export function getEvaluationClientConfig(): EvaluationClientConfig {
  const cfg = getConfig();
  return {
    enabled: Boolean(cfg.settings.modules.evaluation && cfg.evaluation.enabled),
    scale: cfg.evaluation.scale,
    justification: cfg.evaluation.justification,
    oneSubmissionPerDevice: cfg.evaluation.one_submission_per_device_per_team,
  };
}

export async function getPresentationsOverview(): Promise<{
  baseDurationMinutes: number;
  presentations: PresentationRow[];
  wheel: WheelSnapshot;
}> {
  const baseMinutes = getConfig().offers.presentation_slot.base_duration_minutes;
  try {
    const { presentations, wheel } = await withPgTransaction(async (client) => {
      const [presList, wheelSnap] = await Promise.all([
        loadPresentationsOverviewInTx(client, baseMinutes),
        loadWheelSnapshotInTx(client, baseMinutes),
      ]);
      return { presentations: presList, wheel: wheelSnap };
    });
    return { baseDurationMinutes: baseMinutes, presentations, wheel };
  } catch (err) {
    throw mapPgError(err);
  }
}

export async function executePresentationAction(
  action: PresentationActionType,
  teamNumber?: number,
): Promise<{ presentations: PresentationRow[]; wheel: WheelSnapshot }> {
  const baseMinutes = getConfig().offers.presentation_slot.base_duration_minutes;
  try {
    const result = await withPgTransaction(async (client) => {
      if (action === "next_team") {
        await setNextPresentationInTx(client, baseMinutes);
      } else {
        if (teamNumber === undefined) {
          throw new MovementError(
            "VALIDATION",
            400,
            "teamNumber is required for this presentation action.",
          );
        }
        switch (action) {
          case "set_current":
            await setCurrentPresentationInTx(client, teamNumber);
            break;
          case "open_window":
            await openEvaluationWindowInTx(client, teamNumber);
            break;
          case "close_window":
            await closeEvaluationWindowInTx(client, teamNumber);
            break;
          case "finish":
            await finishPresentationInTx(client, teamNumber);
            break;
          case "reopen":
            await reopenPresentationInTx(client, teamNumber);
            break;
        }
      }
      const [presentations, wheel] = await Promise.all([
        loadPresentationsOverviewInTx(client, baseMinutes),
        loadWheelSnapshotInTx(client, baseMinutes),
      ]);
      return { presentations, wheel };
    });

    // Broadcast event name with zero payload data.
    await broadcastRealtimeEvent("evaluation_window_updated");
    return result;
  } catch (err) {
    throw mapPgError(err);
  }
}

export interface TechEvaluationEntry {
  id: string;
  score: number;
  justification: string;
  hidden: boolean;
}

export interface TechEvaluationsByTeam {
  teamNumber: number;
  teamName: string;
  status: PresentationRow["status"];
  slotLabel: string;
  stats: TeamEvaluationStats;
  items: TechEvaluationEntry[];
}

export async function getTechEvaluationsLive(): Promise<{
  scale: { min: number; max: number };
  teams: TechEvaluationsByTeam[];
  exportRows: ExportableEvaluationRow[];
}> {
  const cfg = getConfig();
  const baseMinutes = cfg.offers.presentation_slot.base_duration_minutes;
  const scale = cfg.evaluation.scale;

  try {
    return await withPgTransaction(async (client) => {
      const [overview, evalRes] = await Promise.all([
        loadPresentationsOverviewInTx(client, baseMinutes),
        // Intentionally omit created_at from tech/juror reads so timing never leaks.
        client.query<{
          id: string;
          team_number: number;
          score: number;
          justification: string;
          hidden: boolean;
        }>(`SELECT id, team_number, score, justification, hidden FROM evaluations`),
      ]);

      const evalsByTeam = new Map<number, TechEvaluationEntry[]>();
      for (const row of evalRes.rows) {
        const bucket = evalsByTeam.get(row.team_number) ?? [];
        bucket.push({
          id: row.id,
          score: row.score,
          justification: row.justification,
          hidden: row.hidden,
        });
        evalsByTeam.set(row.team_number, bucket);
      }

      const teams: TechEvaluationsByTeam[] = [];
      const exportRows: ExportableEvaluationRow[] = [];

      for (const pres of overview) {
        const shuffledItems = cryptoShuffle(
          evalsByTeam.get(pres.teamNumber) ?? [],
        );
        const stats = computeTeamEvaluationStats(shuffledItems, scale);

        teams.push({
          teamNumber: pres.teamNumber,
          teamName: pres.teamName,
          status: pres.status,
          slotLabel: pres.slotLabel,
          stats,
          items: shuffledItems,
        });

        for (const item of shuffledItems) {
          exportRows.push({
            teamNumber: pres.teamNumber,
            teamName: pres.teamName,
            score: item.score,
            justification: item.justification,
            hidden: item.hidden,
          });
        }
      }

      return { scale, teams, exportRows };
    });
  } catch (err) {
    throw mapPgError(err);
  }
}

export interface JurorEvaluationCard {
  key: string;
  score: number;
  justification: string;
}

export interface JurorTeamPresentation {
  teamNumber: number;
  teamName: string;
  slotLabel: string;
  stats: TeamEvaluationStats;
  cards: JurorEvaluationCard[];
}

export async function getJurorPresentations(): Promise<{
  eventName: string;
  scale: { min: number; max: number };
  teams: JurorTeamPresentation[];
}> {
  const cfg = getConfig();
  const live = await getTechEvaluationsLive();

  const finishedTeams = live.teams
    .filter((t) => t.status === "finished")
    .map((t) => ({
      teamNumber: t.teamNumber,
      teamName: t.teamName,
      slotLabel: t.slotLabel,
      stats: t.stats,
      // Hidden items count in score stats but are excluded from juror text cards.
      cards: t.items
        .filter((item) => !item.hidden)
        .map((item, idx) => ({
          key: `${t.teamNumber}-${idx}`,
          score: item.score,
          justification: item.justification,
        })),
    }));

  return {
    eventName: cfg.settings.event_name,
    scale: live.scale,
    teams: finishedTeams,
  };
}

export async function setEvaluationHidden(
  evaluationId: string,
  hidden: boolean,
): Promise<{ id: string; hidden: boolean }> {
  try {
    const updated = await withPgTransaction(async (client) => {
      const res = await client.query<{ id: string; hidden: boolean }>(
        `UPDATE evaluations
         SET hidden = $2
         WHERE id = $1
         RETURNING id, hidden`,
        [evaluationId, hidden],
      );
      if (!res.rows[0]) {
        throw new MovementError("NOT_FOUND", 404, "Evaluation not found.");
      }
      return res.rows[0];
    });

    // Empty broadcast notifies tech windows to refetch cleanly.
    await broadcastRealtimeEvent("evaluation_received");
    return updated;
  } catch (err) {
    throw mapPgError(err);
  }
}
