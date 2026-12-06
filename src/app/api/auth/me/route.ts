import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireSession } from "@/lib/auth/session";
import { getTeamNamingStatus } from "@/lib/teams/teamStatus";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireSession();
  if (!auth.ok) {
    return auth.response;
  }

  let needsSetup = false;
  if (auth.session.role === "team" && auth.session.teamNumber !== null) {
    const status = await getTeamNamingStatus(auth.session.teamNumber);
    needsSetup = Boolean(status?.needsSetup);
  }

  return NextResponse.json(
    {
      authenticated: true,
      role: auth.session.role,
      teamNumber: auth.session.teamNumber,
      needsSetup,
    },
    { headers: NO_STORE_HEADERS },
  );
}
