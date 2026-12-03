import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { getTeamMovementsLedger } from "@/lib/movements/ledgerService";
import { runWithPerf } from "@/lib/perf";

export async function GET(request: Request) {
  return runWithPerf("GET /api/tech/movements", async () => {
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

    try {
      const ledger = await getTeamMovementsLedger(teamParam);
      if (!ledger) {
        return NextResponse.json({ error: "Team not found." }, { status: 404 });
      }
      return NextResponse.json(ledger);
    } catch {
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }
  });
}
