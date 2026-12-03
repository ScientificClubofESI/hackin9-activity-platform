import "server-only";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { jwtVerify, SignJWT } from "jose";
import { getConfig } from "@/lib/config/loader";
import { getServerEnv } from "@/lib/env";
import { UI_TEXT } from "@/lib/i18n";

export const SESSION_COOKIE_NAME = "hackin_session";

export type SessionRole = "team" | "tech";

export interface SessionPayload {
  role: SessionRole;
  teamNumber: number | null;
}

function getSigningKey(): Uint8Array {
  const { SESSION_SECRET } = getServerEnv();
  return new TextEncoder().encode(SESSION_SECRET);
}

export async function createSessionToken(
  payload: SessionPayload,
  durationHours: number,
): Promise<string> {
  return new SignJWT({
    role: payload.role,
    teamNumber: payload.teamNumber,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${durationHours}h`)
    .sign(getSigningKey());
}

export async function verifySessionToken(
  token: string,
): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSigningKey(), {
      algorithms: ["HS256"],
    });
    const role = payload.role;
    const teamNumber = payload.teamNumber;

    if (role === "tech" && (teamNumber === null || teamNumber === undefined)) {
      return { role: "tech", teamNumber: null };
    }
    if (
      role === "team" &&
      typeof teamNumber === "number" &&
      Number.isInteger(teamNumber) &&
      teamNumber > 0
    ) {
      return { role: "team", teamNumber };
    }
    return null;
  } catch {
    return null;
  }
}

export async function setSessionCookie(payload: SessionPayload): Promise<void> {
  const config = getConfig();
  const durationHours = config.access.session_duration_hours;
  const token = await createSessionToken(payload, durationHours);
  const cookieStore = await cookies();

  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: durationHours * 60 * 60,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return null;
  }
  return verifySessionToken(token);
}

export async function requireSession(): Promise<
  | { ok: true; session: SessionPayload }
  | { ok: false; response: NextResponse }
> {
  const session = await getSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: UI_TEXT.common.unauthorized },
        { status: 401 },
      ),
    };
  }
  return { ok: true, session };
}

export async function requireTechSession(): Promise<
  | { ok: true; session: SessionPayload & { role: "tech"; teamNumber: null } }
  | { ok: false; response: NextResponse }
> {
  const auth = await requireSession();
  if (!auth.ok) return auth;
  if (auth.session.role !== "tech") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: UI_TEXT.common.forbidden },
        { status: 403 },
      ),
    };
  }
  return {
    ok: true,
    session: { role: "tech", teamNumber: null },
  };
}

export async function requireTeamSession(): Promise<
  | { ok: true; session: SessionPayload & { role: "team"; teamNumber: number } }
  | { ok: false; response: NextResponse }
> {
  const auth = await requireSession();
  if (!auth.ok) return auth;
  if (auth.session.role !== "team" || auth.session.teamNumber === null) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: UI_TEXT.common.forbidden },
        { status: 403 },
      ),
    };
  }
  return {
    ok: true,
    session: { role: "team", teamNumber: auth.session.teamNumber },
  };
}
