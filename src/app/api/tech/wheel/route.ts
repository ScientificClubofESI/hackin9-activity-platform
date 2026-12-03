import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { getWheelSnapshot } from "@/lib/wheel/service";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  try {
    const snapshot = await getWheelSnapshot();
    return NextResponse.json(snapshot, { headers: NO_STORE_HEADERS });
  } catch (err) {
    if (err instanceof MovementError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
