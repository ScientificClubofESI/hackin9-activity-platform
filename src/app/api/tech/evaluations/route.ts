import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const includeHidden = url.searchParams.get("includeHidden") === "true";
  const teamNumberParam = url.searchParams.get("teamNumber");

  const admin = getSupabaseAdminClient();

  let evalQuery = admin
    .from("evaluations")
    .select("id, team_number, score, justification, hidden, created_at")
    .order("created_at", { ascending: false });

  if (!includeHidden) {
    evalQuery = evalQuery.eq("hidden", false);
  }
  if (teamNumberParam !== null) {
    const parsedTeam = Number(teamNumberParam);
    if (!Number.isInteger(parsedTeam) || parsedTeam <= 0) {
      return NextResponse.json(
        { error: "Invalid teamNumber filter." },
        { status: 400 },
      );
    }
    evalQuery = evalQuery.eq("team_number", parsedTeam);
  }

  const [evalRes, teamsRes, presRes] = await Promise.all([
    evalQuery,
    admin
      .from("teams")
      .select("number, name")
      .order("number", { ascending: true }),
    admin
      .from("presentations")
      .select("team_number, status, window_open, extra_seconds, opened_at, closed_at")
      .order("team_number", { ascending: true }),
  ]);

  if (evalRes.error || teamsRes.error || presRes.error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }

  return NextResponse.json({
    evaluations: evalRes.data ?? [],
    teams: teamsRes.data ?? [],
    presentations: presRes.data ?? [],
  });
}

const patchEvaluationSchema = z.object({
  id: z.string().uuid(),
  hidden: z.boolean(),
});

export async function PATCH(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const body: unknown = await request.json().catch(() => null);
  const parsed = patchEvaluationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from("evaluations")
    .update({ hidden: parsed.data.hidden })
    .eq("id", parsed.data.id)
    .select("id, team_number, hidden")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
  if (!data) {
    return NextResponse.json(
      { error: "Evaluation not found." },
      { status: 404 },
    );
  }

  await broadcastRealtimeEvent("evaluation_received", {
    teamNumber: data.team_number,
  });

  return NextResponse.json({ evaluation: data });
}
