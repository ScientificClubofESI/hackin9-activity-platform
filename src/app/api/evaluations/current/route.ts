import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
};

/**
 * Public read-only endpoint returning only the currently open team window.
 * Never reads cookies, headers, or session, and exposes no evaluation counts.
 */
export async function GET() {
  try {
    const config = getConfig();
    if (!config.evaluation.enabled || !config.settings.modules.evaluation) {
      return NextResponse.json(
        { state: "closed" as const },
        { headers: NO_CACHE_HEADERS },
      );
    }

    const admin = getSupabaseAdminClient();
    const { data: currentPres, error: presError } = await admin
      .from("presentations")
      .select("team_number")
      .eq("status", "current")
      .eq("window_open", true)
      .maybeSingle();

    if (presError || !currentPres) {
      return NextResponse.json(
        { state: "closed" as const },
        { headers: NO_CACHE_HEADERS },
      );
    }

    const { data: team, error: teamError } = await admin
      .from("teams")
      .select("number, name")
      .eq("number", currentPres.team_number)
      .maybeSingle();

    if (teamError || !team) {
      return NextResponse.json(
        { state: "closed" as const },
        { headers: NO_CACHE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        state: "open" as const,
        team: { number: team.number, name: team.name },
      },
      { headers: NO_CACHE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { state: "closed" as const },
      { status: 500, headers: NO_CACHE_HEADERS },
    );
  }
}
