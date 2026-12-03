import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { getConfig } from "@/lib/config/loader";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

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
        { headers: NO_STORE_HEADERS },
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
        { headers: NO_STORE_HEADERS },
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
        { headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        state: "open" as const,
        team: { number: team.number, name: team.name },
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { state: "closed" as const },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
