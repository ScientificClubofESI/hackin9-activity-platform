import { NextResponse } from "next/server";
import { requireTeamSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { runWithPerf } from "@/lib/perf";
import { getTeamHistoryData } from "@/lib/team/historyService";

export async function GET() {
  return runWithPerf("GET /api/team/history", async () => {
    const auth = await requireTeamSession();
    if (!auth.ok) return auth.response;

    try {
      // Strictly read from the verified session cookie; never trust client team parameters.
      const data = await getTeamHistoryData(auth.session.teamNumber, {
        includeCancelled: false,
      });
      if (!data) {
        return NextResponse.json({ error: "Team not found." }, { status: 404 });
      }
      return NextResponse.json(data);
    } catch {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }
  });
}
