import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import {
  getTechEvaluationsLive,
  setEvaluationHidden,
} from "@/lib/evaluations/service";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  try {
    const payload = await getTechEvaluationsLive();
    return NextResponse.json(payload, { headers: NO_STORE_HEADERS });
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

const patchEvaluationSchema = z.object({
  id: z.string().uuid(),
  hidden: z.boolean(),
});

export async function PATCH(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  const body: unknown = await request.json().catch(() => null);
  const parsed = patchEvaluationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  try {
    const evaluation = await setEvaluationHidden(
      parsed.data.id,
      parsed.data.hidden,
    );
    return NextResponse.json({ evaluation });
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
