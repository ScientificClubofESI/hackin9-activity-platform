import type { Metadata } from "next";
import {
  ActivitiesHubView,
  type HubActivityItem,
} from "@/components/tech/ActivitiesHubView";
import {
  isActivityHidden,
  isActivityScreenReady,
  isCustomActivityRecord,
} from "@/lib/activities/customValidation";
import { getConfig } from "@/lib/config/loader";
import { getConfiguredTeamCount } from "@/lib/config/schema";
import {
  boundsCappedCounter,
  isTargetedCappedCounter,
  type CappedCounterParams,
} from "@/lib/rules";
import type { RuleType } from "@/lib/rules/types";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Activities",
};

export const dynamic = "force-dynamic";

export default async function TechActivitiesPage() {
  const config = getConfig();
  const admin = getSupabaseAdminClient();
  const currencyShort = config.settings.labels.currency_short;

  const [
    activitiesRes,
    teamsRes,
    movementsRes,
    statesRes,
    allMovActsRes,
    allStateActsRes,
    allCheckinActsRes,
  ] = await Promise.all([
    admin
      .from("activities")
      .select(
        "id, name, sort_order, rule_type, input_mode, params, min_points, max_points, status",
      )
      .order("sort_order", { ascending: true }),
    admin.from("teams").select("number", { count: "exact", head: true }),
    admin
      .from("point_movements")
      .select("activity_id, team_number")
      .eq("kind", "activity")
      .eq("status", "active"),
    admin
      .from("activity_team_state")
      .select("activity_id, team_number")
      .in("status", ["scored", "pitched", "present", "absent"]),
    admin.from("point_movements").select("activity_id"),
    admin.from("activity_team_state").select("activity_id"),
    admin.from("checkin_validations").select("activity_id"),
  ]);

  const recordedByActivity = new Map<string, Set<number>>();
  for (const row of movementsRes.data ?? []) {
    if (!row.activity_id) continue;
    let set = recordedByActivity.get(row.activity_id);
    if (!set) {
      set = new Set<number>();
      recordedByActivity.set(row.activity_id, set);
    }
    set.add(row.team_number as number);
  }
  for (const row of statesRes.data ?? []) {
    let set = recordedByActivity.get(row.activity_id);
    if (!set) {
      set = new Set<number>();
      recordedByActivity.set(row.activity_id, set);
    }
    set.add(row.team_number as number);
  }

  const activitiesWithRecords = new Set<string>();
  for (const r of allMovActsRes.data ?? []) {
    if (typeof r.activity_id === "string") {
      activitiesWithRecords.add(r.activity_id);
    }
  }
  for (const r of allStateActsRes.data ?? []) {
    if (typeof r.activity_id === "string") {
      activitiesWithRecords.add(r.activity_id);
    }
  }
  for (const r of allCheckinActsRes.data ?? []) {
    if (typeof r.activity_id === "string") {
      activitiesWithRecords.add(r.activity_id);
    }
  }

  const totalTeams = teamsRes.count ?? getConfiguredTeamCount(config);
  const initialActivities: HubActivityItem[] = (activitiesRes.data ?? []).map(
    (act) => {
      const parsedParams =
        act.params && typeof act.params === "object" && !Array.isArray(act.params)
          ? (act.params as Record<string, unknown>)
          : {};
      const ruleType = act.rule_type as RuleType;
      const effectiveMaxPoints =
        ruleType === "capped_counter" &&
        totalTeams > 0 &&
        isTargetedCappedCounter(parsedParams as Partial<CappedCounterParams>) &&
        (parsedParams.cap_scope ?? "per_team") === "per_target"
          ? boundsCappedCounter(parsedParams as unknown as CappedCounterParams, {
              teamCount: totalTeams,
            }).max_points
          : act.max_points;

      return {
        id: act.id,
        name: act.name,
        sort_order: act.sort_order,
        rule_type: ruleType,
        input_mode: act.input_mode,
        params: parsedParams,
        min_points: act.min_points,
        max_points: effectiveMaxPoints,
        status: "open",
        custom: isCustomActivityRecord(act.id, act.params),
        hidden: isActivityHidden(act.params),
        hasRecords: activitiesWithRecords.has(act.id),
        recordedCount: recordedByActivity.get(act.id)?.size ?? 0,
        totalTeams,
        screenReady: isActivityScreenReady(ruleType, act.params),
      };
    },
  );

  return (
    <ActivitiesHubView
      currencyShort={currencyShort}
      initialActivities={initialActivities}
      totalTeams={totalTeams}
    />
  );
}
