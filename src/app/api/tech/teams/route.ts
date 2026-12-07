import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { listTeamsWithMembers } from "@/lib/teams/memberService";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  try {
    const data = await listTeamsWithMembers();
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
