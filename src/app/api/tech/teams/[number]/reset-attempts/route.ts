import { NextResponse } from "next/server";
import { resetTeamLoginAttempts } from "@/lib/auth/loginService";
import { requireTechSession } from "@/lib/auth/session";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { UI_TEXT } from "@/lib/i18n";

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
    const found = await resetTeamLoginAttempts(teamNumber);
    if (!found) {
      return NextResponse.json({ error: "Team not found." }, { status: 404 });
    }

    invalidateScoreCaches([teamNumber]);

    return NextResponse.json({
      ok: true,
      teamNumber,
      failedAttempts: 0,
      lockedUntil: null,
    });
  } catch (err) {
    console.error(
      "[POST /api/tech/teams/[number]/reset-attempts]",
      err instanceof Error ? err.message : "Unexpected error",
    );
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
