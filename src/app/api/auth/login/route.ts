import { NextResponse } from "next/server";
import { z } from "zod";
import { loginWithConfig } from "@/lib/auth/loginService";
import { setSessionCookie } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { getTeamNamingStatus } from "@/lib/teams/teamStatus";

const loginBodySchema = z.object({
  target: z.union([z.literal("tech"), z.number().int().positive()]),
  code: z.string(),
});

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = loginBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: UI_TEXT.access.invalidCodeError },
        { status: 401 },
      );
    }

    const result = await loginWithConfig(parsed.data.target, parsed.data.code);
    if (!result.ok) {
      return NextResponse.json(
        result.lockedUntil
          ? { error: result.error, lockedUntil: result.lockedUntil }
          : { error: result.error },
        { status: result.status },
      );
    }

    await setSessionCookie(result.session);

    let needsSetup = false;
    if (result.session.role === "team" && result.session.teamNumber !== null) {
      const status = await getTeamNamingStatus(result.session.teamNumber);
      needsSetup = Boolean(status?.needsSetup);
    }

    return NextResponse.json(
      { ...result.session, needsSetup },
      { status: 200 },
    );
  } catch (err) {
    console.error(
      "[POST /api/auth/login]",
      err instanceof Error ? err.message : "Unexpected error",
    );
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
