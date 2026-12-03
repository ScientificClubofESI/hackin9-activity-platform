import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import {
  executePresentationAction,
  getPresentationsOverview,
} from "@/lib/evaluations/service";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  try {
    const overview = await getPresentationsOverview();
    return NextResponse.json(overview, { headers: NO_STORE_HEADERS });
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

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("next_team"),
    teamNumber: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.enum([
      "set_current",
      "open_window",
      "close_window",
      "finish",
      "reopen",
    ]),
    teamNumber: z.number().int().positive(),
  }),
]);

export async function POST(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  try {
    const result = await executePresentationAction(
      parsed.data.action,
      parsed.data.teamNumber,
    );
    return NextResponse.json(result);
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
