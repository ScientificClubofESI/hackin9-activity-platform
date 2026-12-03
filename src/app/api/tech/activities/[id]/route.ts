import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { createActivityMovements, MovementError } from "@/lib/movements";
import {
  computeLettersWords,
  type LettersWordsCounterParams,
} from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const [activityRes, teamsRes, movementsRes, stateRes] = await Promise.all([
    admin
      .from("activities")
      .select(
        "id, name, sort_order, rule_type, input_mode, params, min_points, max_points, status, finished_at",
      )
      .eq("id", id)
      .maybeSingle(),
    admin
      .from("teams")
      .select("number, name")
      .order("number", { ascending: true }),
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

  return NextResponse.json(
    {
      eventName: config.settings.event_name,
      labels: config.settings.labels,
      activity: activityRes.data,
      teams: teamsRes.data ?? [],
      activeMovements: movementsRes.data ?? [],
      teamStates: stateRes.data ?? [],
    },
    { headers: NO_STORE_HEADERS },
  );
}

const wordEntrySchema = z.object({
  text: z.string().trim(),
  valid: z.boolean(),
});

const lettersWordsBodySchema = z.object({
  teamNumber: z.number().int().positive(),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
  lettersCount: z.number().int().min(0),
  words: z.array(z.union([wordEntrySchema, z.string()])).default([]),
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
    .select("id, rule_type, params")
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

  const { teamNumber, organizer, lettersCount, words } = parsed.data;

  const normalizedWords = words
    .map((entry) =>
      typeof entry === "string"
        ? { text: entry.trim(), valid: true }
        : { text: entry.text.trim(), valid: entry.valid },
    )
    .filter((entry) => entry.text.length > 0);

  const ruleParams = activity.params as LettersWordsCounterParams;
  const computed = computeLettersWords(ruleParams, {
    letters: lettersCount,
    words: normalizedWords,
  });

  const movementResultDetail = {
    played: true,
    lettersCount: computed.lettersCount,
    validWordsCount: computed.validWordsCount,
    totalWordsCount: computed.totalWordsCount,
    words: normalizedWords,
    rawPoints: computed.rawPoints,
    floorApplied: computed.floorApplied,
    capApplied: computed.capApplied,
    detailText: computed.detailText,
  };

  try {
    const result = await createActivityMovements(
      activity.id,
      [
        {
          teamNumber,
          points: computed.points,
          result: movementResultDetail,
        },
      ],
      organizer,
    );

    await broadcastRealtimeEvent("activity_state_updated", {
      activityId: activity.id,
    });

    return NextResponse.json(
      {
        points: computed.points,
        detail: movementResultDetail,
        movementId: result.recorded[0]?.movementId ?? null,
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof MovementError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/tech/activities/[id]]", err);
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
