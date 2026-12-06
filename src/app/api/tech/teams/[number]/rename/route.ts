import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { techRenameTeam } from "@/lib/teams/nameService";

const renameBodySchema = z.object({
  name: z.string(),
});

export async function POST(
  request: Request,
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
    const body: unknown = await request.json().catch(() => null);
    const parsed = renameBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid team name." },
        { status: 400 },
      );
    }

    const outcome = await techRenameTeam(teamNumber, parsed.data.name);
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
      "[POST /api/tech/teams/[number]/rename]",
      err instanceof Error ? err.message : "Unexpected error",
    );
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
