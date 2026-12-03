import { NextResponse } from "next/server";
import { getPgPool } from "@/lib/db/pg";

export const dynamic = "force-dynamic";

/**
 * Public liveness/readiness endpoint checking database connectivity.
 * Returns { ok: true } with no secrets or sensitive error details.
 */
export async function GET() {
  try {
    await getPgPool().query("SELECT 1");
    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error(
      "[GET /api/health]",
      err instanceof Error ? err.message : "Database unreachable",
    );
    return NextResponse.json(
      { ok: false, error: "Service unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
