import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { cancelMovement, MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { positiveBigintIdSchema } from "@/lib/validation/ids";

const cancelBodySchema = z.object({
  movementId: positiveBigintIdSchema("movementId"),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
});

export async function POST(request: Request) {
  return runWithPerf("POST /api/tech/movements/cancel", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const raw: unknown = await request.json().catch(() => null);
    const parsed = cancelBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 },
      );
    }

    try {
      const result = await cancelMovement(parsed.data);
      return NextResponse.json(result);
    } catch (err) {
      if (err instanceof MovementError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      console.error("[POST /api/tech/movements/cancel]", err);
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }
  });
}
