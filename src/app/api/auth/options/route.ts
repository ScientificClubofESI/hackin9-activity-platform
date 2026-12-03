import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export async function GET() {
  try {
    const config = getConfig();
    const admin = getSupabaseAdminClient();

    const { data: teams, error } = await admin
      .from("teams")
      .select("number, name")
      .order("number", { ascending: true });

    if (error) {
      return NextResponse.json(
        { error: "Failed to load teams." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      eventName: config.settings.event_name,
      labels: config.settings.labels,
      modules: config.settings.modules,
      codeLength: config.access.code_length,
      teams: teams ?? [],
      evaluation: config.evaluation,
    });
  } catch (err) {
    console.error("[GET /api/auth/options]", err);
    return NextResponse.json(
      { error: "Server configuration error." },
      { status: 500 },
    );
  }
}
