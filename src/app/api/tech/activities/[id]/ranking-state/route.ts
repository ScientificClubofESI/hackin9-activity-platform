import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import { mutateRankingDraftState } from "@/lib/activities/rankingService";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { positiveBigintIdSchema } from "@/lib/validation/ids";

const draftActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("set_status"),
    teamNumber: positiveBigintIdSchema("teamNumber"),
    status: z.enum(["present", "absent"]),
  }),
  z.object({
    type: z.literal("set_team_place"),
    teamNumber: positiveBigintIdSchema("teamNumber"),
    place: z.number().int().positive().nullable(),
  }),
  z.object({
    type: z.literal("set_podium_slot"),
    place: z.number().int().positive(),
    teamNumber: positiveBigintIdSchema("teamNumber").nullable(),
  }),
  z.object({
    type: z.literal("mark_all_present"),
  }),
]);

const bodySchema = z.object({
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
  action: draftActionSchema,
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return runWithPerf("POST /api/tech/activities/[id]/ranking-state", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    const { id } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 },
      );
    }

    try {
      const result = await mutateRankingDraftState(
        id,
        parsed.data.organizer,
        parsed.data.action,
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
  });
}
