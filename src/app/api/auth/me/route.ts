import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";

export async function GET() {
  const auth = await requireSession();
  if (!auth.ok) {
    return auth.response;
  }
  return NextResponse.json({
    authenticated: true,
    role: auth.session.role,
    teamNumber: auth.session.teamNumber,
  });
}
