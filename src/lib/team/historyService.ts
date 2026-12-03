import "server-only";
import { getConfig } from "@/lib/config/loader";
import type { RuleType } from "@/lib/rules/types";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { toSafeInt } from "@/lib/validation/ids";
import {
  buildTeamHistoryViewModel,
  type RawTeamMovementRow,
  type TeamActivitySummaryRow,
  type TeamOtherEntryRow,
} from "./historyPresenter";

export interface TeamDashboardPayload {
  eventName: string;
  labels: {
    currency_short: string;
    currency_name: string;
    team: string;
  };
  team: {
    number: number;
    name: string;
  };
  members: Array<{ id: number; name: string }>;
  total: number;
  activities: TeamActivitySummaryRow[];
  otherEntries: TeamOtherEntryRow[];
  loginStatus?: {
    failedAttempts: number;
    lockedUntil: string | null;
  };
}

export async function getTeamHistoryData(
  teamNumber: number,
  options: { includeCancelled: boolean; includeLoginStatus?: boolean },
): Promise<TeamDashboardPayload | null> {
  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [teamRes, membersRes, totalsRes, activitiesRes, movementsRes] =
    await Promise.all([
      admin
        .from("teams")
        .select(
          options.includeLoginStatus
            ? "number, name, failed_attempts, locked_until"
            : "number, name",
        )
        .eq("number", teamNumber)
        .maybeSingle(),
      admin
        .from("members")
        .select("id, name")
        .eq("team_number", teamNumber)
        .order("id", { ascending: true }),
      admin
        .from("team_totals")
        .select("total")
        .eq("team_number", teamNumber)
        .maybeSingle(),
      admin
        .from("activities")
        .select("id, name, sort_order, rule_type")
        .order("sort_order", { ascending: true }),
      admin
        .from("point_movements")
        .select(
          "id, team_number, kind, points, status, activity_id, label, result, entered_by, created_at, cancelled_by, cancelled_at",
        )
        .eq("team_number", teamNumber)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }),
    ]);

  if (
    teamRes.error ||
    membersRes.error ||
    totalsRes.error ||
    activitiesRes.error ||
    movementsRes.error
  ) {
    throw new Error("Failed to load team history.");
  }

  if (!teamRes.data) {
    return null;
  }

  const activityRows = (activitiesRes.data ?? []).map((a) => ({
    id: a.id as string,
    name: a.name as string,
    sort_order: Number(a.sort_order),
    rule_type: a.rule_type as RuleType,
  }));

  const rawMovements: RawTeamMovementRow[] = (movementsRes.data ?? []).map(
    (m) => ({
      id: Number(m.id),
      team_number: Number(m.team_number),
      kind: m.kind as RawTeamMovementRow["kind"],
      points: Number(m.points),
      status: m.status as "active" | "cancelled",
      activity_id: (m.activity_id as string | null) ?? null,
      label: (m.label as string | null) ?? null,
      title: null,
      result: (m.result as Record<string, unknown> | null) ?? null,
      entered_by: m.entered_by as string,
      created_at: m.created_at as string,
      cancelled_by: (m.cancelled_by as string | null) ?? null,
      cancelled_at: (m.cancelled_at as string | null) ?? null,
    }),
  );

  const viewModel = buildTeamHistoryViewModel({
    activities: activityRows,
    movements: rawMovements,
    includeCancelled: options.includeCancelled,
  });

  const teamRow = teamRes.data as unknown as {
    number: number;
    name: string;
    failed_attempts?: number;
    locked_until?: string | null;
  };

  return {
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    team: {
      number: toSafeInt(teamRow.number),
      name: teamRow.name,
    },
    members: (membersRes.data ?? []).map((m) => ({
      id: toSafeInt(m.id),
      name: m.name as string,
    })),
    total:
      totalsRes.data?.total != null
        ? toSafeInt(totalsRes.data.total)
        : config.scoring.starting_points,
    activities: viewModel.activities,
    otherEntries: viewModel.otherEntries,
    ...(options.includeLoginStatus
      ? {
          loginStatus: {
            failedAttempts: Number(teamRow.failed_attempts ?? 0),
            lockedUntil: teamRow.locked_until ?? null,
          },
        }
      : {}),
  };
}
