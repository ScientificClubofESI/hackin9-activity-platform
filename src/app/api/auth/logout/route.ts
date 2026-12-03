import { NextResponse } from "next/server";
import { clearSessionCookie, requireSession } from "@/lib/auth/session";

export async function POST() {
  const auth = await requireSession();
  if (!auth.ok) {
    return auth.response;
  }

  await clearSessionCookie();
  return NextResponse.json({ ok: true });
}
