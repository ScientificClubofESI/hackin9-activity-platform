export const MEMBER_NAME_MIN_LENGTH = 2;
export const MEMBER_NAME_MAX_LENGTH = 60;

const CONTROL_OR_MARKUP_RE = /[\u0000-\u001F\u007F-\u009F<>]/;
const ALLOWED_MEMBER_NAME_RE = /^[\p{L}\p{M}\p{Nd} ._'()-]+$/u;
const HAS_LETTER_RE = /\p{L}/u;
const LEADING_MARK_RE = /^\p{M}/u;

/**
 * Normalizes a participant member name using Unicode NFC, trimming outer whitespace
 * and collapsing internal whitespace runs to single spaces.
 */
export function normalizeMemberName(raw: string): string {
  return raw.normalize("NFC").trim().replace(/\s+/g, " ");
}

/**
 * Canonical key for case- and accent-insensitive duplicate checks within a team.
 */
export function canonicalMemberNameKey(name: string): string {
  return normalizeMemberName(name)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .normalize("NFC");
}

export type MemberNameValidationResult =
  | { ok: true; normalizedName: string }
  | { ok: false; error: string };

/**
 * Validates character set, trimmed length, and script rules for a team member's full name.
 */
export function validateMemberNameFormat(
  rawName: string,
): MemberNameValidationResult {
  if (typeof rawName !== "string") {
    return { ok: false, error: "Enter a member name." };
  }

  if (CONTROL_OR_MARKUP_RE.test(rawName)) {
    return {
      ok: false,
      error: "Member name contains unsupported characters.",
    };
  }

  const normalizedName = normalizeMemberName(rawName);
  const length = Array.from(normalizedName).length;

  if (length === 0) {
    return { ok: false, error: "Enter a member name." };
  }
  if (length < MEMBER_NAME_MIN_LENGTH) {
    return {
      ok: false,
      error: `Member name must be at least ${MEMBER_NAME_MIN_LENGTH} characters.`,
    };
  }
  if (length > MEMBER_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Member name must be at most ${MEMBER_NAME_MAX_LENGTH} characters.`,
    };
  }
  if (
    LEADING_MARK_RE.test(normalizedName) ||
    !ALLOWED_MEMBER_NAME_RE.test(normalizedName)
  ) {
    return {
      ok: false,
      error: "Use letters, numbers, spaces, or - _ . ' ( ) only.",
    };
  }
  if (!HAS_LETTER_RE.test(normalizedName)) {
    return {
      ok: false,
      error: "Member name must contain at least one letter.",
    };
  }

  return { ok: true, normalizedName };
}
