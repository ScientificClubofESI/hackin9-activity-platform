import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { createCustomActivity } from "@/lib/activities/customService";
import {
  createCustomActivityPayloadSchema,
  isActivityHidden,
  isActivityScreenReady,
  isCustomActivityRecord,
} from "@/lib/activities/customValidation";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import type { RuleType } from "@/lib/rules";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const config = getConfig();
  const admin = getSupabaseAdminClient();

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
        "id, name, sort_order, rule_type, input_mode, params, min_points, max_points, status, finished_at",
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
      .select("activity_id, team_number, status")
      .in("status", ["scored", "pitched", "present", "absent"]),
    admin.from("point_movements").select("activity_id"),
    admin.from("activity_team_state").select("activity_id"),
    admin.from("checkin_validations").select("activity_id"),
  ]);

  if (
    activitiesRes.error ||
    teamsRes.error ||
    movementsRes.error ||
    statesRes.error ||
    allMovActsRes.error ||
    allStateActsRes.error ||
    allCheckinActsRes.error
  ) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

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

  const totalTeams = teamsRes.count ?? 0;
  const activities = (activitiesRes.data ?? []).map((act) => ({
    ...act,
    status: "open" as const,
    finished_at: null,
    custom: isCustomActivityRecord(act.id, act.params),
    hidden: isActivityHidden(act.params),
    hasRecords: activitiesWithRecords.has(act.id),
    recordedCount: recordedByActivity.get(act.id)?.size ?? 0,
    totalTeams,
    screenReady: isActivityScreenReady(act.rule_type as RuleType, act.params),
  }));

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    totalTeams,
    activities,
  });
}

export async function POST(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createCustomActivityPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  try {
    const activity = await createCustomActivity(parsed.data);
    return NextResponse.json({ activity }, { status: 201 });
  } catch (err) {
    if (err instanceof MovementError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
