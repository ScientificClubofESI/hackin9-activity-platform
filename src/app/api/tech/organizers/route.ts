import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTechSession } from "@/lib/auth/session";
import {
  addSharedOrganizer,
  listSharedOrganizers,
} from "@/lib/activities/organizersService";
import { UI_TEXT } from "@/lib/i18n";
import { MovementError } from "@/lib/movements";

export const dynamic = "force-dynamic";

const createOrganizerSchema = z.object({
  name: z.string(),
});

export async function GET() {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  try {
    const organizers = await listSharedOrganizers();
    return NextResponse.json(
      { organizers },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("Failed to fetch organizers", err);
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireTechSession();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400 },
    );
  }

  const parsed = createOrganizerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Organizer name is required." },
      { status: 400 },
    );
  }

  try {
    const result = await addSharedOrganizer(parsed.data.name);
    return NextResponse.json(result, {
      status: result.created ? 201 : 200,
    });
  } catch (err) {
    if (err instanceof MovementError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status },
      );
    }
    console.error("Failed to save organizer", err);
    return NextResponse.json(
      { error: "Could not save organizer. Please try again." },
      { status: 500 },
    );
  }
}
