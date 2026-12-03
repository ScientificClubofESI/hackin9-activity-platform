import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { cancelMovement, MovementError } from "@/lib/movements";
import { getTransfersSnapshot } from "@/lib/transfers/service";
import { positiveBigintIdSchema } from "@/lib/validation/ids";

const bodySchema = z.object({
  movementId: positiveBigintIdSchema("movementId"),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
});

export async function POST(request: Request) {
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
    const cancelled = await cancelMovement({
      movementId: parsed.data.movementId,
      organizer: parsed.data.organizer,
    });
    const snapshot = await getTransfersSnapshot();
    return NextResponse.json({ cancelled, snapshot });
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
