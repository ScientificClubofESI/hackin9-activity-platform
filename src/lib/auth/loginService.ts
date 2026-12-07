import "server-only";
import bcrypt from "bcryptjs";
import type { SessionPayload } from "@/lib/auth/session";
import { isValidTechnicalLoginInput } from "@/lib/auth/technicalPassword";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export type LoginTarget = "tech" | number;

export interface AccessLockRow {
  code_hash: string;
  failed_attempts: number;
  locked_until: string | null;
}

export interface AccessLockConfig {
  codeLength: number;
  maxFailedAttempts: number;
  lockoutMinutes: number;
}

export interface AccessStore {
  getTargetRow: (target: LoginTarget) => Promise<AccessLockRow | null>;
  updateTargetLock: (
    target: LoginTarget,
    failedAttempts: number,
    lockedUntil: string | null,
  ) => Promise<void>;
  verifyCodeHash: (plainCode: string, hash: string) => Promise<boolean>;
}

export type LoginAttemptOutcome =
  | { ok: true; session: SessionPayload }
  | {
      ok: false;
      status: 401 | 429;
      error: string;
      lockedUntil?: string;
    };

/**
 * Pure lockout check + counter update calculation.
 * Returns null if the account is currently locked, or the effective failed attempt
 * baseline once any expired lockout has elapsed.
 */
export function evaluateLockState(
  row: Pick<AccessLockRow, "failed_attempts" | "locked_until">,
  nowMs: number,
): { locked: true; lockedUntil: string; remainingMinutes: number } | { locked: false; baseAttempts: number } {
  if (row.locked_until) {
    const lockedUntilMs = new Date(row.locked_until).getTime();
    if (Number.isFinite(lockedUntilMs) && lockedUntilMs > nowMs) {
      const remainingMinutes = Math.max(
        1,
        Math.ceil((lockedUntilMs - nowMs) / 60_000),
      );
      return {
        locked: true,
        lockedUntil: row.locked_until,
        remainingMinutes,
      };
    }
    // Lockout window has expired; reset baseline counter so the next failure starts fresh.
    return { locked: false, baseAttempts: 0 };
  }
  return { locked: false, baseAttempts: row.failed_attempts ?? 0 };
}

/**
 * Executes a login attempt against either `technical_access` or `teams`, enforcing
 * uniform generic errors on invalid format/length, unknown team, and wrong code,
 * and applying config-driven per-target lockout.
 */
export async function executeLoginAttempt(
  input: { target: LoginTarget; code: string; nowMs?: number },
  accessConfig: AccessLockConfig,
  store: AccessStore,
): Promise<LoginAttemptOutcome> {
  const isTechTarget = input.target === "tech";
  const trimmedCode = input.code.trim();
  const invalidError = isTechTarget
    ? UI_TEXT.access.invalidPasswordError
    : UI_TEXT.access.invalidCodeError;

  const isCodeShapeValid = isTechTarget
    ? isValidTechnicalLoginInput(trimmedCode)
    : /^\d+$/.test(trimmedCode) && trimmedCode.length === accessConfig.codeLength;

  if (!isCodeShapeValid) {
    return {
      ok: false,
      status: 401,
      error: invalidError,
    };
  }

  const row = await store.getTargetRow(input.target);
  if (!row) {
    return {
      ok: false,
      status: 401,
      error: invalidError,
    };
  }

  const nowMs = input.nowMs ?? Date.now();
  const lockState = evaluateLockState(row, nowMs);
  if (lockState.locked) {
    return {
      ok: false,
      status: 429,
      error: `${UI_TEXT.access.lockedOutError} (${lockState.remainingMinutes} min remaining)`,
      lockedUntil: lockState.lockedUntil,
    };
  }

  const valid = await store.verifyCodeHash(trimmedCode, row.code_hash);
  if (!valid) {
    const nextAttempts = lockState.baseAttempts + 1;
    const shouldLock = nextAttempts >= accessConfig.maxFailedAttempts;
    const lockedUntil = shouldLock
      ? new Date(nowMs + accessConfig.lockoutMinutes * 60_000).toISOString()
      : null;

    await store.updateTargetLock(input.target, nextAttempts, lockedUntil);

    if (shouldLock && lockedUntil) {
      return {
        ok: false,
        status: 429,
        error: `${UI_TEXT.access.lockedOutError} (${accessConfig.lockoutMinutes} min)`,
        lockedUntil,
      };
    }

    return {
      ok: false,
      status: 401,
      error: invalidError,
    };
  }

  await store.updateTargetLock(input.target, 0, null);

  return {
    ok: true,
    session:
      input.target === "tech"
        ? { role: "tech", teamNumber: null }
        : { role: "team", teamNumber: input.target },
  };
}

export function createSupabaseAccessStore(): AccessStore {
  const admin = getSupabaseAdminClient();

  return {
    async getTargetRow(target: LoginTarget) {
      if (target === "tech") {
        const { data, error } = await admin
          .from("technical_access")
          .select("code_hash, failed_attempts, locked_until")
          .eq("id", 1)
          .maybeSingle();
        if (error) {
          throw new Error("Database error loading access credentials.");
        }
        return (data as AccessLockRow | null) ?? null;
      }

      const { data, error } = await admin
        .from("teams")
        .select("code_hash, failed_attempts, locked_until")
        .eq("number", target)
        .maybeSingle();
      if (error) {
        throw new Error("Database error loading team credentials.");
      }
      return (data as AccessLockRow | null) ?? null;
    },

    async updateTargetLock(target, failedAttempts, lockedUntil) {
      if (target === "tech") {
        const { error } = await admin
          .from("technical_access")
          .update({
            failed_attempts: failedAttempts,
            locked_until: lockedUntil,
          })
          .eq("id", 1);
        if (error) {
          throw new Error("Failed to update access lockout state.");
        }
        return;
      }

      const { error } = await admin
        .from("teams")
        .update({
          failed_attempts: failedAttempts,
          locked_until: lockedUntil,
        })
        .eq("number", target);
      if (error) {
        throw new Error("Failed to update team lockout state.");
      }
    },

    async verifyCodeHash(plainCode, hash) {
      return bcrypt.compare(plainCode, hash);
    },
  };
}

export async function loginWithConfig(
  target: LoginTarget,
  code: string,
): Promise<LoginAttemptOutcome> {
  const config = getConfig();
  return executeLoginAttempt(
    { target, code },
    {
      codeLength: config.access.code_length,
      maxFailedAttempts: config.access.max_failed_attempts,
      lockoutMinutes: config.access.lockout_minutes,
    },
    createSupabaseAccessStore(),
  );
}

/**
 * Resets a team's failed login attempts and clears any active lockout.
 * Returns false if the team does not exist.
 */
export async function resetTeamLoginAttempts(
  teamNumber: number,
  admin = getSupabaseAdminClient(),
): Promise<boolean> {
  const { data, error } = await admin
    .from("teams")
    .update({ failed_attempts: 0, locked_until: null })
    .eq("number", teamNumber)
    .select("number")
    .maybeSingle();

  if (error) {
    throw new Error("Failed to reset login attempts.");
  }

  return Boolean(data);
}
