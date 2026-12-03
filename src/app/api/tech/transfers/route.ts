import { NextResponse } from "next/server";
import { z } from "zod";
import { NO_STORE_HEADERS } from "@/lib/api/noStore";
import { requireTechSession } from "@/lib/auth/session";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";
import { runWithPerf } from "@/lib/perf";
import { createTransfer, getTransfersSnapshot } from "@/lib/transfers/service";

export const dynamic = "force-dynamic";

export async function GET() {
  return runWithPerf("GET /api/tech/transfers", async () => {
    const auth = await requireTechSession();
    if (!auth.ok) return auth.response;

    try {
      const snapshot = await getTransfersSnapshot();
      return NextResponse.json(snapshot, { headers: NO_STORE_HEADERS });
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

const bodySchema = z.object({
  buyerTeam: z.number().int().positive(),
  sellerTeam: z.number().int().positive(),
  amount: z.number(),
  digitPosition: z.number(),
  digitVerified: z.boolean(),
  organizer: z.string().trim().min(1, UI_TEXT.tech.organizerRequired),
  confirmDuplicate: z.boolean().optional(),
});

export async function POST(request: Request) {
  return runWithPerf("POST /api/tech/transfers", async () => {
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
      const result = await createTransfer(parsed.data);
      return NextResponse.json(result, { status: result.created ? 201 : 200 });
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
