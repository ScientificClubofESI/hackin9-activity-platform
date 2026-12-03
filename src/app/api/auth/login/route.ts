import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { setSessionCookie } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

const loginSchema = z.object({
  target: z.union([z.literal("tech"), z.number().int().positive()]),
  code: z.string().trim().regex(/^\d+$/, "Access code must be numeric"),
});

interface AccessRow {
  code_hash: string;
  failed_attempts: number;
  locked_until: string | null;
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: UI_TEXT.access.invalidCodeError },
        { status: 400 },
      );
    }

    const config = getConfig();
    const { target, code } = parsed.data;
    if (code.length !== config.access.code_length) {
      return NextResponse.json(
        { error: UI_TEXT.access.invalidCodeError },
        { status: 400 },
      );
    }

    const admin = getSupabaseAdminClient();
    const isTech = target === "tech";

    let row: AccessRow | null = null;
    if (isTech) {
      const { data, error } = await admin
        .from("technical_access")
        .select("code_hash, failed_attempts, locked_until")
        .eq("id", 1)
        .maybeSingle();

      if (error || !data) {
        return NextResponse.json(
          { error: UI_TEXT.common.unexpectedError },
          { status: 500 },
        );
      }
      row = data as AccessRow;
    } else {
      const { data, error } = await admin
        .from("teams")
        .select("code_hash, failed_attempts, locked_until")
        .eq("number", target)
        .maybeSingle();

      if (error) {
        return NextResponse.json(
          { error: UI_TEXT.common.unexpectedError },
          { status: 500 },
        );
      }
      if (!data) {
        return NextResponse.json(
          { error: UI_TEXT.access.invalidCodeError },
          { status: 401 },
        );
      }
      row = data as AccessRow;
    }

    const nowMs = Date.now();
    if (row.locked_until) {
      const lockedUntilMs = new Date(row.locked_until).getTime();
      if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
        const remainingMinutes = Math.max(
          1,
          Math.ceil((lockedUntilMs - nowMs) / 60_000),
        );
        return NextResponse.json(
          {
            error: `${UI_TEXT.access.lockedOutError} (${remainingMinutes} min remaining)`,
            lockedUntil: row.locked_until,
          },
          { status: 429 },
        );
      }
    }

    const valid = await bcrypt.compare(code, row.code_hash);
    if (!valid) {
      const nextAttempts = (row.failed_attempts ?? 0) + 1;
      const shouldLock = nextAttempts >= config.access.max_failed_attempts;
      const lockedUntil = shouldLock
        ? new Date(
            nowMs + config.access.lockout_minutes * 60_000,
          ).toISOString()
        : null;

      if (isTech) {
        await admin
          .from("technical_access")
          .update({
            failed_attempts: nextAttempts,
            locked_until: lockedUntil,
          })
          .eq("id", 1);
      } else {
        await admin
          .from("teams")
          .update({
            failed_attempts: nextAttempts,
            locked_until: lockedUntil,
          })
          .eq("number", target);
      }

      if (shouldLock) {
        return NextResponse.json(
          {
            error: `${UI_TEXT.access.lockedOutError} (${config.access.lockout_minutes} min)`,
            lockedUntil,
          },
          { status: 429 },
        );
      }

      return NextResponse.json(
        { error: UI_TEXT.access.invalidCodeError },
        { status: 401 },
      );
    }

    // Reset lockout counters on successful login
    if (isTech) {
      await admin
        .from("technical_access")
        .update({ failed_attempts: 0, locked_until: null })
        .eq("id", 1);
    } else {
      await admin
        .from("teams")
        .update({ failed_attempts: 0, locked_until: null })
        .eq("number", target);
    }

    const sessionPayload = isTech
      ? { role: "tech" as const, teamNumber: null }
      : { role: "team" as const, teamNumber: target };

    await setSessionCookie(sessionPayload);

    return NextResponse.json(sessionPayload, { status: 200 });
  } catch (err) {
    console.error("[POST /api/auth/login]", err);
    return NextResponse.json(
      { error: UI_TEXT.common.unexpectedError },
      { status: 500 },
    );
  }
}
