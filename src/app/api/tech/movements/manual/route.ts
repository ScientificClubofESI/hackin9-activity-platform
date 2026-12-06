import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { createManualMovement, MovementError } from "@/lib/movements";

const manualBodySchema = z.object({
  teamNumber: z.number().int().positive(),
  activityId: z.string().trim().min(1).nullable(),
  label: z.string().trim().max(200).nullable().optional(),
  points: z
    .number()
    .int()
    .refine((n) => n !== 0, "Points must be a non-zero integer."),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
  organizerKind: z.enum(["listed", "other"]).optional(),
});

export async function POST(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const raw: unknown = await request.json().catch(() => null);
  const parsed = manualBodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  try {
    const result = await createManualMovement(parsed.data);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof MovementError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[POST /api/tech/movements/manual]", err);
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
