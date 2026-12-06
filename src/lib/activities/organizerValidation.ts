export type OrganizerKind = "listed" | "other";

export const ORGANIZER_MIN_CHARS = 2;
export const ORGANIZER_MAX_CHARS = 40;
export const MANUAL_LABEL_MIN_CHARS = 2;
export const MANUAL_LABEL_MAX_CHARS = 60;

/**
 * Organizer free-text names: letters of any script (plus combining marks),
 * digits, spaces, and `- _ . '` only.
 */
const FREE_ORGANIZER_PATTERN = /^[\p{L}\p{M}\p{N} \-_.']+$/u;

/**
 * Manual activity reason/name when "Other" is chosen: letters of any script,
 * digits, spaces, `- _ . '` and common punctuation (`& ! , : / ( ) + ?`).
 */
const MANUAL_OTHER_LABEL_PATTERN = /^[\p{L}\p{M}\p{N} \-_.&'!,:/()+?]+$/u;

export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

export function normalizeFreeText(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").normalize("NFC");
}

export function validateFreeOrganizerName(raw: string): {
  ok: true;
  normalized: string;
} | {
  ok: false;
  error: string;
} {
  const normalized = normalizeFreeText(raw);
  const len = countCodePoints(normalized);
  if (len < ORGANIZER_MIN_CHARS || len > ORGANIZER_MAX_CHARS) {
    return {
      ok: false,
      error: `Organizer name must be between ${ORGANIZER_MIN_CHARS} and ${ORGANIZER_MAX_CHARS} characters.`,
    };
  }
  if (!FREE_ORGANIZER_PATTERN.test(normalized)) {
    return {
      ok: false,
      error:
        "Organizer name may contain letters, digits, spaces, and - _ . ' only.",
    };
  }
  return { ok: true, normalized };
}

export function validateManualOtherLabel(raw: string): {
  ok: true;
  normalized: string;
} | {
  ok: false;
  error: string;
} {
  const normalized = normalizeFreeText(raw);
  const len = countCodePoints(normalized);
  if (len < MANUAL_LABEL_MIN_CHARS || len > MANUAL_LABEL_MAX_CHARS) {
    return {
      ok: false,
      error: `Activity name must be between ${MANUAL_LABEL_MIN_CHARS} and ${MANUAL_LABEL_MAX_CHARS} characters.`,
    };
  }
  if (!MANUAL_OTHER_LABEL_PATTERN.test(normalized)) {
    return {
      ok: false,
      error:
        "Activity name may contain letters, digits, spaces, and common punctuation only.",
    };
  }
  return { ok: true, normalized };
}
