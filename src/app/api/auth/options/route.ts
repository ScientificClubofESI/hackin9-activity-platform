import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { accessOptionsReadCache } from "@/lib/cache/serverCache";
import { getConfig } from "@/lib/config/loader";
import { resolveConfigTeamName } from "@/lib/config/schema";
import { DEFAULT_TEAM_NAME_TEMPLATE } from "@/lib/formatters";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const cached = accessOptionsReadCache.get("options");
    if (cached) {
      return NextResponse.json(cached, { headers: NO_STORE_HEADERS });
    }

    const config = getConfig();
    const defaultNameTemplate =
      config.settings.teams?.default_name_template ?? DEFAULT_TEAM_NAME_TEMPLATE;
    const admin = getSupabaseAdminClient();

    const { data: teams, error } = await admin
      .from("teams")
      .select("number, name")
      .order("number", { ascending: true });

    if (error) {
      return NextResponse.json(
        { error: "Failed to load teams." },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    const fallbackTeams = config.teams.map((t) => ({
      number: t.number,
      name: resolveConfigTeamName(t, defaultNameTemplate),
    }));

    const payload = {
      eventName: config.settings.event_name,
      labels: config.settings.labels,
      modules: config.settings.modules,
      codeLength: config.access.code_length,
      defaultNameTemplate,
      teams: teams && teams.length > 0 ? teams : fallbackTeams,
      evaluation: config.evaluation,
    };
    accessOptionsReadCache.set("options", payload);

    return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[GET /api/auth/options]", err);
    return NextResponse.json(
      { error: "Server configuration error." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
