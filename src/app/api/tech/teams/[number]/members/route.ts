import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { addTeamMember } from "@/lib/teams/memberService";
import { normalizeBigintId } from "@/lib/validation/ids";

const addMemberSchema = z.object({
  name: z.string(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ number: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { number } = await context.params;
  const teamNumber = normalizeBigintId(number);
  if (teamNumber === null) {
    return NextResponse.json({ error: "Invalid team number." }, { status: 400 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = addMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid member name." },
      { status: 400 },
    );
  }

  try {
    const outcome = await addTeamMember(teamNumber, parsed.data.name);
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }

    return NextResponse.json(
      { ok: true, member: outcome.member, members: outcome.members },
      { status: 201 },
    );
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
