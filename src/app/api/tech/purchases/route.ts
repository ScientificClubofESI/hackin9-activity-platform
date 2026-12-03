import { NextResponse } from "next/server";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { getPurchasesSnapshot } from "@/lib/purchases/service";

export async function GET() {
  return runWithPerf("GET /api/tech/purchases", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    try {
      const snapshot = await getPurchasesSnapshot();
      return NextResponse.json(snapshot);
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
  });
}
