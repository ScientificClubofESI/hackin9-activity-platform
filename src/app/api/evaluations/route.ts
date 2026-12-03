import { NextResponse } from "next/server";
import { z } from "zod";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * Anonymous evaluation submission endpoint.
 * Intentionally requires NO session cookie and records ZERO author data
 * (no IP, no user-agent, no device id, no session link, no body logging).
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

    const body: unknown = await request.json().catch(() => null);
    const { min: minScore, max: maxScore } = config.evaluation.scale;
    const { min_length: minLen, max_length: maxLen } =
      config.evaluation.justification;

    const payloadSchema = z.object({
      teamNumber: z.number().int().positive(),
      score: z.number().int().min(minScore).max(maxScore),
      justification: z.string(),
    });

    const parsed = payloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: UI_TEXT.evaluationBar.invalidScore },
        { status: 400 },
      );
    }

    const trimmedJustification = parsed.data.justification.trim();
    if (
      trimmedJustification.length < minLen ||
      trimmedJustification.length > maxLen
    ) {
      return NextResponse.json(
        {
          error: `${UI_TEXT.evaluationBar.invalidLengthPrefix} ${minLen} ${UI_TEXT.evaluationBar.invalidLengthAnd} ${maxLen} ${UI_TEXT.evaluationBar.invalidLengthSuffix}`,
        },
        { status: 400 },
      );
    }

    const admin = getSupabaseAdminClient();
    const { data: presentation, error: presError } = await admin
      .from("presentations")
      .select("team_number, status, window_open")
      .eq("team_number", parsed.data.teamNumber)
      .maybeSingle();

    if (presError) {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }

    if (
      !presentation ||
      presentation.status !== "current" ||
      !presentation.window_open
    ) {
      return NextResponse.json(
        { error: "The evaluation window is not open for this team." },
        { status: 409 },
      );
    }

    const { error: insertError } = await admin.from("evaluations").insert({
      team_number: parsed.data.teamNumber,
      score: parsed.data.score,
      justification: trimmedJustification,
    });

    if (insertError) {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }

    await broadcastRealtimeEvent("evaluation_received", {
      teamNumber: parsed.data.teamNumber,
    });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
