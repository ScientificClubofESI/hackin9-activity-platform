import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { finishActivity, MovementError } from "@/lib/movements";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;

  try {
    const updated = await finishActivity(id);
    await broadcastRealtimeEvent("ranking_updated", {
      activityId: id,
      status: "finished",
    });
    return NextResponse.json({ activity: updated });
  } catch (err) {
    if (err instanceof MovementError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/tech/activities/[id]/finish]", err);
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
