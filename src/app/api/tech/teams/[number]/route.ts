import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { getTeamHistoryData } from "@/lib/team/historyService";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ number: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { number } = await context.params;
  const teamNumber = Number(number);
  if (!Number.isInteger(teamNumber) || teamNumber <= 0) {
    return NextResponse.json({ error: "Invalid team number." }, { status: 400 });
  }

  try {
    const data = await getTeamHistoryData(teamNumber, {
      includeCancelled: true,
      includeLoginStatus: true,
    });
    if (!data) {
      return NextResponse.json({ error: "Team not found." }, { status: 404 });
    }
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
