import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { removeTeamMember, updateTeamMember } from "@/lib/teams/memberService";
import { normalizeBigintId } from "@/lib/validation/ids";

const updateMemberSchema = z.object({
  name: z.string(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ number: string; memberId: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { number, memberId: rawMemberId } = await context.params;
  const teamNumber = normalizeBigintId(number);
  if (teamNumber === null) {
    return NextResponse.json({ error: "Invalid team number." }, { status: 400 });
  }

  const memberId = normalizeBigintId(rawMemberId);
  if (memberId === null) {
    return NextResponse.json({ error: "Invalid member ID." }, { status: 400 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = updateMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid member name." },
      { status: 400 },
    );
  }

  try {
    const outcome = await updateTeamMember(
      teamNumber,
      memberId,
      parsed.data.name,
    );
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }

    return NextResponse.json(
      { ok: true, member: outcome.member, members: outcome.members },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ number: string; memberId: string }> },
) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const { number, memberId: rawMemberId } = await context.params;
  const teamNumber = normalizeBigintId(number);
  if (teamNumber === null) {
    return NextResponse.json({ error: "Invalid team number." }, { status: 400 });
  }

  const memberId = normalizeBigintId(rawMemberId);
  if (memberId === null) {
    return NextResponse.json({ error: "Invalid member ID." }, { status: 400 });
  }

  try {
    const outcome = await removeTeamMember(teamNumber, memberId);
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        removedMemberId: outcome.removedMemberId,
        members: outcome.members,
      },
      { status: 200 },
    );
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
