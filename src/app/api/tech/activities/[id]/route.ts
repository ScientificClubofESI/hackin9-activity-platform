import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { withPgTransaction } from "@/lib/db/pg";
import { UI_TEXT } from "@/lib/i18n";
import {
  computeActivityPoints,
  type LettersWordsCounterParams,
} from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [activityRes, teamsRes, organizersRes, movementsRes, stateRes] =
    await Promise.all([
      admin
        .from("activities")
        .select(
          "id, name, sort_order, rule_type, input_mode, params, min_points, max_points, status",
        )
        .eq("id", id)
        .maybeSingle(),
      admin
        .from("teams")
        .select("number, name")
        .order("number", { ascending: true }),
      admin
        .from("organizers")
        .select("id, name")
        .order("name", { ascending: true }),
      admin
        .from("point_movements")
        .select("id, team_number, points, result, entered_by, created_at")
        .eq("activity_id", id)
        .eq("kind", "activity")
        .eq("status", "active")
        .order("team_number", { ascending: true }),
      admin
        .from("activity_team_state")
        .select("team_number, status, place, data, updated_at")
        .eq("activity_id", id),
    ]);

  if (
    activityRes.error ||
    teamsRes.error ||
    organizersRes.error ||
    movementsRes.error ||
    stateRes.error
  ) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  if (!activityRes.data) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    activity: activityRes.data,
    teams: teamsRes.data ?? [],
    organizers: organizersRes.data ?? [],
    activeMovements: movementsRes.data ?? [],
    teamStates: stateRes.data ?? [],
  });
}

const lettersWordsBodySchema = z.object({
  teamNumber: z.number().int().positive(),
  organizerName: z.string().trim().min(1),
  played: z.boolean(),
  lettersCount: z.number().int().min(0),
  validWordsCount: z.number().int().min(0),
  words: z.array(z.string().trim().min(1)).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const admin = getSupabaseAdminClient();

  const { data: activity, error: actErr } = await admin
    .from("activities")
    .select("id, name, rule_type, params, status")
    .eq("id", id)
    .maybeSingle();

  if (actErr) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
  if (!activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }
  if (activity.status !== "open") {
    return NextResponse.json(
      { error: "This activity is marked as finished." },
      { status: 409 },
    );
  }

  if (activity.rule_type !== "letters_words_counter") {
    return NextResponse.json(
      {
        error: `Activity scoring for rule_type "${activity.rule_type}" is not implemented yet.`,
      },
      { status: 501 },
    );
  }

  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = lettersWordsBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues.map((i) => i.message).join("; "),
      },
      { status: 400 },
    );
  }

  const { teamNumber, organizerName, played, lettersCount, validWordsCount, words } =
    parsed.data;

  // Verify team and organizer exist in DB
  const [teamRes, orgRes] = await Promise.all([
    admin.from("teams").select("number").eq("number", teamNumber).maybeSingle(),
    admin
      .from("organizers")
      .select("name")
      .eq("name", organizerName)
      .maybeSingle(),
  ]);

  if (teamRes.error || orgRes.error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
  if (!teamRes.data) {
    return NextResponse.json({ error: "Team not found." }, { status: 404 });
  }
  const organizer = orgRes.data;
  if (!organizer) {
    return NextResponse.json({ error: "Invalid organizer." }, { status: 400 });
  }

  const ruleParams = activity.params as LettersWordsCounterParams;
  const computed = computeActivityPoints("letters_words_counter", ruleParams, {
    played,
    lettersCount,
    validWordsCount,
    words,
  });

  try {
    const result = await withPgTransaction(async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM point_movements
         WHERE activity_id = $1 AND team_number = $2 AND kind = 'activity' AND status = 'active'
         LIMIT 1`,
        [activity.id, teamNumber],
      );

      if (existing.rows.length > 0) {
        return { conflict: true as const };
      }

      let movementId: string | null = null;

      // DB check constraint requires point_movements.points <> 0; absent = 0 leaves no movement row.
      if (computed.value !== 0) {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO point_movements (
             team_number, kind, points, activity_id, result, rule_snapshot, entered_by
           )
           VALUES ($1, 'activity', $2, $3, $4::jsonb, $5::jsonb, $6)
           RETURNING id`,
          [
            teamNumber,
            computed.value,
            activity.id,
            JSON.stringify(computed.detail),
            JSON.stringify(ruleParams),
            organizer.name,
          ],
        );
        movementId = inserted.rows[0]?.id ?? null;
      }

      await client.query(
        `INSERT INTO activity_team_state (activity_id, team_number, status, data)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (activity_id, team_number) DO UPDATE
           SET status = EXCLUDED.status,
               data = EXCLUDED.data`,
        [
          activity.id,
          teamNumber,
          played ? "scored" : "absent",
          JSON.stringify(computed.detail),
        ],
      );

      return { conflict: false as const, movementId };
    });

    if (result.conflict) {
      return NextResponse.json(
        { error: UI_TEXT.tech.activities.duplicateError },
        { status: 409 },
      );
    }

    await broadcastRealtimeEvent("ranking_updated", {
      activityId: activity.id,
      teamNumber,
    });

    return NextResponse.json(
      {
        points: computed.value,
        detail: computed.detail,
        movementId: result.movementId,
      },
      { status: 201 },
    );
  } catch (err) {
    const pgCode =
      typeof err === "object" && err !== null && "code" in err
        ? (err as { code?: string }).code
        : undefined;

    if (pgCode === "23505") {
      return NextResponse.json(
        { error: UI_TEXT.tech.activities.duplicateError },
        { status: 409 },
      );
    }

    console.error("[POST /api/tech/activities/[id]]", err);
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
