import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { getJurorPresentations } from "@/lib/evaluations/service";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  try {
    const payload = await getJurorPresentations();
    return NextResponse.json(payload);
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
