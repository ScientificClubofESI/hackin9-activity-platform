import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const { data, error } = await admin
    .from("activities")
    .select(
      "id, name, sort_order, rule_type, input_mode, min_points, max_points, status",
    )
    .order("sort_order", { ascending: true });

  if (error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  return NextResponse.json({
    eventName: config.settings.event_name,
    labels: config.settings.labels,
    activities: data ?? [],
  });
}
