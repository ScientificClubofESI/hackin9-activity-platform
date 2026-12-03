import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { purchaseExtraTime } from "@/lib/purchases/service";

const bodySchema = z.object({
  teamNumber: z.number().int().positive(),
  tierSeconds: z.number().int().positive(),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
});

export async function POST(request: Request) {
  return runWithPerf("POST /api/tech/purchases/time", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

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
      const result = await purchaseExtraTime(
        parsed.data.teamNumber,
        parsed.data.tierSeconds,
        parsed.data.organizer,
      );
      return NextResponse.json(result, { status: 201 });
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
