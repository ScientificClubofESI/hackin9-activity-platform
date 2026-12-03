import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { getCounterSnapshot } from "@/lib/activities/counterService";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return runWithPerf("GET /api/tech/activities/[id]/counter", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const { id } = await context.params;

    try {
      const snapshot = await getCounterSnapshot(id);
      return NextResponse.json(snapshot);
    } catch (err) {
      if (err instanceof MovementError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: err.status },
        );
      }
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }
  });
}
