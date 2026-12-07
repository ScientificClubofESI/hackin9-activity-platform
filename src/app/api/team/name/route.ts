import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTeamSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { claimTeamName, updateOwnTeamName } from "@/lib/teams/nameService";

const setTeamNameSchema = z.object({
  name: z.string(),
});

const patchTeamNameSchema = z.object({
  name: z.string(),
  expectedCurrentName: z.string().optional(),
});

export async function POST(request: Request) {
  const auth = await requireTeamSession();
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = setTeamNameSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid team name." },
        { status: 400 },
      );
    }

    const outcome = await claimTeamName(auth.session.teamNumber, parsed.data.name);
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
      "[POST /api/team/name]",
      err instanceof Error ? err.message : "Unexpected error",
    );
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const auth = await requireTeamSession();
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = patchTeamNameSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid team name." },
        { status: 400 },
      );
    }

    const outcome = await updateOwnTeamName(
      auth.session.teamNumber,
      parsed.data.name,
      parsed.data.expectedCurrentName,
    );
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
      "[PATCH /api/team/name]",
      err instanceof Error ? err.message : "Unexpected error",
    );
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
