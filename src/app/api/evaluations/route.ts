import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config/loader";
import { validateEvaluationSubmission } from "@/lib/evaluations/validation";
import { UI_TEXT } from "@/lib/i18n";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * Anonymous evaluation submission endpoint.
 * Strictly reads NO cookies, NO headers, NO session, and logs NO request data.
 * Inserts ONLY (team_number, score, justification, created_at) with created_at = opened_at.
 */
export async function POST(request: Request) {
  try {
    const config = getConfig();
    if (!config.evaluation.enabled || !config.settings.modules.evaluation) {
      return NextResponse.json(
        { error: "Evaluations are disabled." },
        { status: 403 },
      );
    }

    const rawBody: unknown = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const bodyRecord = rawBody as Record<string, unknown>;
    const validation = validateEvaluationSubmission(
      {
        teamNumber: bodyRecord.teamNumber,
        score: bodyRecord.score,
        justification: bodyRecord.justification,
      },
      config.evaluation,
    );

    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const teamNumber = bodyRecord.teamNumber as number;
    const score = bodyRecord.score as number;

    const admin = getSupabaseAdminClient();
    const { data: presentation, error: presError } = await admin
      .from("presentations")
      .select("team_number, status, window_open, opened_at, closed_at")
      .eq("team_number", teamNumber)
      .maybeSingle();

    if (presError) {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }

    const isCurrentlyOpen =
      Boolean(presentation) &&
      presentation?.status === "current" &&
      Boolean(presentation?.window_open) &&
      Boolean(presentation?.opened_at);

    const graceSeconds = config.evaluation.close_grace_seconds ?? 10;
    let isWithinGrace = false;
    if (
      !isCurrentlyOpen &&
      graceSeconds > 0 &&
      presentation &&
      presentation.status === "finished" &&
      presentation.opened_at &&
      presentation.closed_at
    ) {
      const closedMs = Date.parse(presentation.closed_at);
      if (Number.isFinite(closedMs)) {
        const elapsedMs = Date.now() - closedMs;
        isWithinGrace = elapsedMs >= 0 && elapsedMs <= graceSeconds * 1000;
      }
    }

    if (!presentation || (!isCurrentlyOpen && !isWithinGrace) || !presentation.opened_at) {
      return NextResponse.json(
        { error: "The evaluation window is not open for this team." },
        { status: 409 },
      );
    }

    const { error: insertError } = await admin.from("evaluations").insert({
      team_number: teamNumber,
      score,
      justification: validation.trimmedJustification,
      created_at: presentation.opened_at,
    });

    if (insertError) {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }

    await broadcastRealtimeEvent("evaluation_received");
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
