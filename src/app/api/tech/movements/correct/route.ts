import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { correctMovement, MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { positiveBigintIdSchema } from "@/lib/validation/ids";

const correctBodySchema = z.object({
  movementId: positiveBigintIdSchema("movementId"),
  points: z
    .number()
    .int()
    .refine((n) => n !== 0, "Replacement points must be a non-zero integer."),
  label: z.string().trim().max(200).nullable().optional(),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
});

export async function POST(request: Request) {
  return runWithPerf("POST /api/tech/movements/correct", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const raw: unknown = await request.json().catch(() => null);
    const parsed = correctBodySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 },
      );
    }

    try {
      const result = await correctMovement(parsed.data);
      return NextResponse.json(result);
    } catch (err) {
      if (err instanceof MovementError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      console.error("[POST /api/tech/movements/correct]", err);
      return NextResponse.json(
        { error: UI_TEXT.common.unexpectedError },
        { status: 500 },
      );
    }
  });
}
