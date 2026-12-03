import { z } from "zod";

const DIGITS_ONLY_RE = /^\d+$/;

/**
 * Normalizes a Postgres bigint identifier (which `node-postgres` returns as a
 * string and JSON callers may send as a number or digits-only string) into a
 * canonical positive safe JS integer. Returns `null` for empty strings, signs,
 * decimals, scientific notation, non-digits, zero, negatives, or values above
 * `Number.MAX_SAFE_INTEGER`.
 */
export function normalizeBigintId(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!DIGITS_ONLY_RE.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

/**
 * Reusable Zod schema for Postgres bigint identifiers (`members.id`,
 * `checkin_validations.id`, `point_movements.id`, etc.).
 */
export function positiveBigintIdSchema(fieldName = "ID") {
  return z.unknown().transform((value, ctx): number => {
    const normalized = normalizeBigintId(value);
    if (normalized === null) {
      ctx.addIssue({
        code: "custom",
        message: `${fieldName} must be a positive integer.`,
      });
      return z.NEVER;
    }
    return normalized;
  });
}

/**
 * Normalizes integer / bigint / numeric values returned by pg or PostgREST.
 */
export function toSafeInt(value: unknown, fallback = 0): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.trunc(value) : fallback;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      return fallback;
    }
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function toNullableSafeInt(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const normalized = toSafeInt(value, Number.NaN);
  return Number.isFinite(normalized) ? normalized : null;
}
