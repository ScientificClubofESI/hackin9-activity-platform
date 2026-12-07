export const TECHNICAL_PASSWORD_MIN_LENGTH = 5;
export const TECHNICAL_PASSWORD_MAX_LENGTH = 72;

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const DIGITS_ONLY_RE = /^\d+$/;
const HAS_LETTER_RE = /\p{L}/u;
const HAS_DIGIT_OR_SYMBOL_RE = /[\p{N}\p{P}\p{S}]/u;

export type TechnicalPasswordPolicyResult =
  | { ok: true; normalized: string }
  | { ok: false; error: string };

/**
 * Validates login input shape for Technical Team authentication.
 * Unlike participant codes, does NOT restrict to digits or `access.code_length`,
 * allowing uppercase/lowercase letters, digits, and special characters up to bcrypt's 72-byte limit.
 */
export function isValidTechnicalLoginInput(rawPassword: string): boolean {
  if (typeof rawPassword !== "string") return false;
  const trimmed = rawPassword.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > TECHNICAL_PASSWORD_MAX_LENGTH
  ) {
    return false;
  }
  return !CONTROL_CHAR_RE.test(trimmed);
}

/**
 * Validates provisioned/rotated Technical Team passwords (5+ chars, non-numeric,
 * supporting uppercase and lowercase letters, numbers, and special characters).
 */
export function validateTechnicalPasswordPolicy(
  rawPassword: string,
): TechnicalPasswordPolicyResult {
  if (typeof rawPassword !== "string") {
    return {
      ok: false,
      error: "Technical team password is required.",
    };
  }

  const trimmed = rawPassword.trim();
  if (CONTROL_CHAR_RE.test(trimmed)) {
    return {
      ok: false,
      error: "Technical team password contains unsupported control characters.",
    };
  }

  if (trimmed.length < TECHNICAL_PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      error: `Technical team password must be at least ${TECHNICAL_PASSWORD_MIN_LENGTH} characters.`,
    };
  }

  if (trimmed.length > TECHNICAL_PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `Technical team password must be at most ${TECHNICAL_PASSWORD_MAX_LENGTH} characters.`,
    };
  }

  if (
    DIGITS_ONLY_RE.test(trimmed) ||
    !HAS_LETTER_RE.test(trimmed) ||
    !HAS_DIGIT_OR_SYMBOL_RE.test(trimmed)
  ) {
    return {
      ok: false,
      error:
        "Technical team password cannot be numeric-only and must combine letters with numbers or special characters.",
    };
  }

  return { ok: true, normalized: trimmed };
}
