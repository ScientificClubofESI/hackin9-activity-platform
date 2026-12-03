import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export type EvaluationWindowState = "no_presentation" | "open" | "closed";

export async function GET() {
  try {
    const config = getConfig();
    if (!config.evaluation.enabled || !config.settings.modules.evaluation) {
      return NextResponse.json({
        enabled: false,
        state: "no_presentation" as EvaluationWindowState,
        teamNumber: null,
        teamName: null,
        scale: config.evaluation.scale,
        justification: config.evaluation.justification,
        oneSubmissionPerDevice:
          config.evaluation.one_submission_per_device_per_team,
      });
    }

    const admin = getSupabaseAdminClient();
    const { data: presentations, error: presError } = await admin
      .from("presentations")
      .select("team_number, status, window_open, closed_at")
      .order("closed_at", { ascending: false, nullsFirst: false });

    if (presError) {
      return NextResponse.json(
        { error: "Failed to load evaluation status." },
        { status: 500 },
      );
    }

    const current = (presentations ?? []).find((p) => p.status === "current");
    const lastFinished = (presentations ?? []).find(
      (p) => p.status === "finished" && p.closed_at !== null,
    );

    const activeRow = current ?? lastFinished ?? null;

    let teamName: string | null = null;
    if (activeRow) {
      const { data: team } = await admin
        .from("teams")
        .select("name")
        .eq("number", activeRow.team_number)
        .maybeSingle();
      teamName = team?.name ?? null;
    }

    let state: EvaluationWindowState = "no_presentation";
    if (current) {
      state = current.window_open ? "open" : "closed";
    } else if (lastFinished) {
      state = "closed";
    }

    return NextResponse.json({
      enabled: true,
      state,
      teamNumber: activeRow?.team_number ?? null,
      teamName,
      scale: config.evaluation.scale,
      justification: config.evaluation.justification,
      oneSubmissionPerDevice:
        config.evaluation.one_submission_per_device_per_team,
    });
  } catch (err) {
    console.error("[GET /api/evaluations/status]", err);
    return NextResponse.json(
      { error: "Failed to load evaluation status." },
      { status: 500 },
    );
  }
}
