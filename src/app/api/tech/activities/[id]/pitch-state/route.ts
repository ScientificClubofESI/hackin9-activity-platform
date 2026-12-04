import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { setTeamPitchState } from "@/lib/activities/rankingService";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { positiveBigintIdSchema } from "@/lib/validation/ids";

const bodySchema = z.object({
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
  teamNumber: positiveBigintIdSchema("teamNumber"),
  pitched: z.boolean(),
  place: z.number().int().positive().nullable().optional(),
  seq: z.number().int().min(0).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return runWithPerf("POST /api/tech/activities/[id]/pitch-state", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const { id } = await context.params;

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const parsed = bodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 },
      );
    }

    try {
      const result = await setTeamPitchState(
        id,
        parsed.data.teamNumber,
        {
          pitched: parsed.data.pitched,
          place: parsed.data.place ?? null,
        },
        parsed.data.organizer,
      );
      return NextResponse.json({
        ...result,
        ...(parsed.data.seq !== undefined ? { seq: parsed.data.seq } : {}),
      });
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
