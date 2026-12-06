import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import {
  deleteCustomActivity,
  updateCustomActivity,
} from "@/lib/activities/customService";
import { patchCustomActivityPayloadSchema } from "@/lib/activities/customValidation";
import { getEffectiveTeamStatus } from "@/lib/activities/rankingState";
import { getConfig } from "@/lib/config/loader";
import { rankingParamsSchema } from "@/lib/config/schema";
import { UI_TEXT } from "@/lib/i18n";
import { createActivityMovements, MovementError } from "@/lib/movements";
import {
  computeLettersWords,
  type LettersWordsCounterParams,
} from "@/lib/rules";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { positiveBigintIdSchema } from "@/lib/validation/ids";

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

  const [activityRes, teamsRes, movementsRes, stateRes, totalsRes] =
    await Promise.all([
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
      admin.from("team_totals").select("team_number, total"),
    ]);

  if (
    activityRes.error ||
    teamsRes.error ||
    movementsRes.error ||
    stateRes.error ||
    totalsRes.error
  ) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  if (!activityRes.data) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  const rawActivity = activityRes.data;
  const normalizedActivity = {
    ...rawActivity,
    status: "open" as const,
    finished_at: null,
  };

  let normalizedStates = stateRes.data ?? [];
  if (rawActivity.rule_type === "ranking") {
    const parsedParams = rankingParamsSchema.safeParse(rawActivity.params);
    if (
      parsedParams.success &&
      parsedParams.data.participation_default === "absent"
    ) {
      normalizedStates = normalizedStates.map((st) => {
        const effective = getEffectiveTeamStatus(
          st.status as string | null,
          "absent",
        );
        return {
          ...st,
          status: effective,
          place: effective === "pitched" ? st.place : null,
        };
      });
    }
  }

  return NextResponse.json(
    {
      eventName: config.settings.event_name,
      labels: config.settings.labels,
      earnedCeiling: config.scoring.team_earned_ceiling ?? null,
      activity: normalizedActivity,
      teams: teamsRes.data ?? [],
      activeMovements: movementsRes.data ?? [],
      teamStates: normalizedStates,
      teamTotals: totalsRes.data ?? [],
    },
    { headers: NO_STORE_HEADERS },
  );
}

const wordEntrySchema = z.object({
  text: z.string().trim(),
  valid: z.boolean(),
});

const lettersWordsBodySchema = z.object({
  teamNumber: positiveBigintIdSchema("teamNumber"),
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

    const recordedEntry = result.recorded[0];
    void broadcastRealtimeEvent("activity_state_updated", {
      activityId: activity.id,
    });

    return NextResponse.json(
      {
        points: recordedEntry?.points ?? computed.points,
        computedPoints: computed.points,
        capped: recordedEntry?.capped ?? false,
        ceilingReached: recordedEntry?.ceilingReached ?? false,
        detail: movementResultDetail,
        movementId: recordedEntry?.movementId ?? null,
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

const deleteActivityBodySchema = z.object({
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = patchCustomActivityPayloadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  try {
    const activity = await updateCustomActivity(id, parsed.data);
    return NextResponse.json({ activity });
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

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = deleteActivityBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  try {
    const result = await deleteCustomActivity(id, parsed.data.organizer);
    return NextResponse.json(result);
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
