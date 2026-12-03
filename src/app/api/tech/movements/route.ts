import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import { toNullableSafeInt, toSafeInt } from "@/lib/validation/ids";

export async function GET(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const teamParam = Number(url.searchParams.get("teamNumber"));
  if (!Number.isInteger(teamParam) || teamParam <= 0) {
    return NextResponse.json(
      { error: "Valid teamNumber query parameter is required." },
      { status: 400 },
    );
  }

  const admin = getSupabaseAdminClient();

  const [totalRes, historyRes, rawRes] = await Promise.all([
    admin
      .from("team_totals")
      .select("team_number, name, total, rank")
      .eq("team_number", teamParam)
      .maybeSingle(),
    admin
      .from("team_history")
      .select(
        "id, team_number, kind, points, status, title, result, entered_by, created_at, cancelled_by, cancelled_at",
      )
      .eq("team_number", teamParam)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
    admin
      .from("point_movements")
      .select("id, activity_id, label, transfer_id, related_team, replaces_id")
      .eq("team_number", teamParam),
  ]);

  if (totalRes.error || historyRes.error || rawRes.error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  if (!totalRes.data) {
    return NextResponse.json({ error: "Team not found." }, { status: 404 });
  }

  const metaById = new Map(
    (rawRes.data ?? []).map((r) => [toSafeInt(r.id), r]),
  );

  const movements = (historyRes.data ?? []).map((row) => {
    const id = toSafeInt(row.id);
    const meta = metaById.get(id);
    return {
      ...row,
      id,
      team_number: toSafeInt(row.team_number),
      points: toSafeInt(row.points),
      activity_id: (meta?.activity_id as string | null) ?? null,
      label: (meta?.label as string | null) ?? null,
      transfer_id: (meta?.transfer_id as string | null) ?? null,
      related_team: toNullableSafeInt(meta?.related_team),
      replaces_id: toNullableSafeInt(meta?.replaces_id),
    };
  });

  return NextResponse.json({
    teamNumber: toSafeInt(totalRes.data.team_number),
    teamName: totalRes.data.name,
    total: toSafeInt(totalRes.data.total),
    rank: toSafeInt(totalRes.data.rank, 1),
    movements,
  });
}
