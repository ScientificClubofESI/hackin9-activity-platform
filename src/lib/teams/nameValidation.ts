import { z } from "zod";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatDefaultTeamName,
} from "@/lib/formatters";

export const TEAM_NAME_MIN_LENGTH = 2;
export const TEAM_NAME_MAX_LENGTH = 30;

const CONTROL_OR_MARKUP_RE = /[\u0000-\u001F\u007F-\u009F<>]/;
const ALLOWED_TEAM_NAME_RE = /^[\p{L}\p{M}\p{Nd} ._'&!-]+$/u;
const HAS_LETTER_RE = /\p{L}/u;
const LEADING_MARK_RE = /^\p{M}/u;

/**
 * Normalizes a raw team name with Unicode NFC, trimming outer whitespace
 * and collapsing internal whitespace runs to single spaces.
 */
export function normalizeTeamName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

/**
 * Counts Unicode code points rather than UTF-16 code units.
 */
export function unicodeCodePointLength(value: string): number {
  return Array.from(value).length;
}

/**
 * Canonicalizes a team name for case- and accent-insensitive uniqueness
 * and reserved-name comparisons.
 */
export function canonicalTeamNameKey(name: string): string {
  return normalizeTeamName(name)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .normalize("NFC");
}

export type TeamNameFormatValidationResult =
  | { ok: true; normalizedName: string; length: number }
  | { ok: false; error: string };

/**
 * Validates character set, Unicode length, and structure of a team name.
 */
export function validateTeamNameFormat(
  rawName: string,
): TeamNameFormatValidationResult {
  if (typeof rawName !== "string") {
    return { ok: false, error: "Enter a team name." };
  }

  if (CONTROL_OR_MARKUP_RE.test(rawName)) {
    return {
      ok: false,
      error: "Team name contains unsupported characters.",
    };
  }

  const normalizedName = normalizeTeamName(rawName);
  const length = unicodeCodePointLength(normalizedName);

  if (length === 0) {
    return { ok: false, error: "Enter a team name." };
  }
  if (length < TEAM_NAME_MIN_LENGTH) {
    return {
      ok: false,
      error: `Team name must be at least ${TEAM_NAME_MIN_LENGTH} characters.`,
    };
  }
  if (length > TEAM_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Team name must be at most ${TEAM_NAME_MAX_LENGTH} characters.`,
    };
  }
  if (
    LEADING_MARK_RE.test(normalizedName) ||
    !ALLOWED_TEAM_NAME_RE.test(normalizedName)
  ) {
    return {
      ok: false,
      error:
        "Use letters, numbers, spaces, or - _ . ' & ! only.",
    };
  }
  if (!HAS_LETTER_RE.test(normalizedName)) {
    return {
      ok: false,
      error: "Team name must contain at least one letter.",
    };
  }

  return { ok: true, normalizedName, length };
}

export const teamNameZodSchema = z
  .string()
  .superRefine((val, ctx) => {
    const res = validateTeamNameFormat(val);
    if (!res.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: res.error,
      });
    }
  });

export interface ReservedTeamNameContext {
  teamNumbers: number[];
  defaultNameTemplate?: string;
  technicalTeamLabel?: string;
  existingTeams?: Array<{ number: number; name: string }>;
  excludeTeamNumber?: number;
}

export type TeamNameAvailabilityResult =
  | { ok: true }
  | { ok: false; reason: "reserved" | "taken"; error: string };

/**
 * Checks a validated, normalized team name against reserved placeholders,
 * the technical team role label, and existing team names (case- and accent-insensitively).
 */
export function checkReservedTeamName(
  normalizedName: string,
  context: ReservedTeamNameContext,
): TeamNameAvailabilityResult {
  const candidateKey = canonicalTeamNameKey(normalizedName);
  const template = context.defaultNameTemplate ?? DEFAULT_TEAM_NAME_TEMPLATE;

  const reservedKeys = new Set<string>();
  for (const num of context.teamNumbers) {
    reservedKeys.add(
      canonicalTeamNameKey(formatDefaultTeamName(num, template)),
    );
  }
  reservedKeys.add(canonicalTeamNameKey("Technical Team"));
  if (context.technicalTeamLabel?.trim()) {
    reservedKeys.add(canonicalTeamNameKey(context.technicalTeamLabel));
  }

  if (reservedKeys.has(candidateKey)) {
    return {
      ok: false,
      reason: "reserved",
      error: "This name is reserved and cannot be used.",
    };
  }

  if (context.existingTeams) {
    for (const existing of context.existingTeams) {
      if (
        context.excludeTeamNumber !== undefined &&
        existing.number === context.excludeTeamNumber
      ) {
        continue;
      }
      if (canonicalTeamNameKey(existing.name) === candidateKey) {
        return {
          ok: false,
          reason: "taken",
          error: "This name is already taken.",
        };
      }
    }
  }

  return { ok: true };
}
