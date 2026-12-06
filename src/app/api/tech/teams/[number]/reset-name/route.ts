import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { techResetTeamName } from "@/lib/teams/nameService";

export async function POST(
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
    const outcome = await techResetTeamName(teamNumber);
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }

    return NextResponse.json(
      { ok: true, team: outcome.team },
      { status: 200 },
    );
  } catch (err) {
    console.error(
      "[POST /api/tech/teams/[number]/reset-name]",
      err instanceof Error ? err.message : "Unexpected error",
    );
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
