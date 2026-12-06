import type {
  LettersWordsCounterInput,
  LettersWordsCounterParams,
  RuleBounds,
  RuleComputationResult,
} from "./types";

function assertNonNegativeInt(value: number, fieldName: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${fieldName} must be a non-negative integer.`);
  }
}

function toSafeNonNegInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

/**
 * Safely normalizes `letters_words_counter` params so partial/missing DB fields
 * never produce NaN or crash client/server scoring calculations.
 */
export function normalizeLettersWordsParams(
  raw: unknown,
): LettersWordsCounterParams {
  const rec =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const floor_points = toSafeNonNegInt(rec.floor_points, 0);
  const cap_points = Math.max(floor_points, toSafeNonNegInt(rec.cap_points, 0));
  return {
    points_per_letter: toSafeNonNegInt(rec.points_per_letter, 0),
    points_per_word: toSafeNonNegInt(rec.points_per_word, 0),
    floor_points,
    cap_points,
    absence_points: toSafeNonNegInt(rec.absence_points, 0),
  };
}

export function computeLettersWordsCounter(
  params: LettersWordsCounterParams,
  input: LettersWordsCounterInput,
): RuleComputationResult {
  assertNonNegativeInt(input.lettersCount, "lettersCount");
  assertNonNegativeInt(input.validWordsCount, "validWordsCount");

  if (!input.played) {
    return {
      value: params.absence_points,
      detail: {
        played: false,
        lettersCount: 0,
        validWordsCount: 0,
        words: [],
        rawPoints: 0,
        clampedReason: "absent",
      },
    };
  }

  const rawPoints =
    input.lettersCount * params.points_per_letter +
    input.validWordsCount * params.points_per_word;

  const floored = Math.max(params.floor_points, rawPoints);
  const value = Math.min(params.cap_points, floored);

  let clampedReason: "none" | "floor" | "cap" = "none";
  if (rawPoints < params.floor_points) {
    clampedReason = "floor";
  } else if (rawPoints > params.cap_points) {
    clampedReason = "cap";
  }

  return {
    value,
    detail: {
      played: true,
      lettersCount: input.lettersCount,
      validWordsCount: input.validWordsCount,
      words: input.words ?? [],
      rawPoints,
      clampedReason,
    },
  };
}

export function boundsLettersWordsCounter(
  params: LettersWordsCounterParams,
): RuleBounds {
  return {
    min_points: Math.min(params.absence_points, params.floor_points),
    max_points: params.cap_points,
  };
}

export interface WordEntryInput {
  text: string;
  valid: boolean;
}

export interface ComputeLettersWordsInput {
  letters: number;
  words: WordEntryInput[];
}

export interface ComputeLettersWordsResult {
  points: number;
  rawPoints: number;
  floorApplied: boolean;
  capApplied: boolean;
  lettersCount: number;
  validWordsCount: number;
  totalWordsCount: number;
  detailText: string;
}

/**
 * Pure calculation for Find the Word (letters_words_counter) from explicit
 * letter count and a list of { text, valid } word entries.
 */
export function computeLettersWords(
  params: LettersWordsCounterParams,
  input: ComputeLettersWordsInput,
): ComputeLettersWordsResult {
  assertNonNegativeInt(input.letters, "letters");

  const validWordsCount = input.words.filter(
    (w) => w.valid && w.text.trim().length > 0,
  ).length;
  const totalWordsCount = input.words.filter(
    (w) => w.text.trim().length > 0,
  ).length;

  const rawPoints =
    input.letters * params.points_per_letter +
    validWordsCount * params.points_per_word;

  const floored = Math.max(params.floor_points, rawPoints);
  const points = Math.min(params.cap_points, floored);
  const floorApplied = rawPoints < params.floor_points;
  const capApplied = rawPoints > params.cap_points;

  const letterUnit = input.letters === 1 ? "letter" : "letters";
  const wordUnit = validWordsCount === 1 ? "valid word" : "valid words";
  const lettersPart =
    params.points_per_letter === 1
      ? `${input.letters} ${letterUnit}`
      : `${input.letters} ${letterUnit} × ${params.points_per_letter}`;
  const baseText = `${lettersPart} + ${validWordsCount} ${wordUnit} × ${params.points_per_word} = ${rawPoints} points`;

  let detailText = baseText;
  if (floorApplied && capApplied) {
    detailText = `${baseText}, clamped -> ${points}`;
  } else if (floorApplied) {
    detailText = `${baseText}, floor applied -> ${points}`;
  } else if (capApplied) {
    detailText = `${baseText}, cap applied -> ${points}`;
  }

  return {
    points,
    rawPoints,
    floorApplied,
    capApplied,
    lettersCount: input.letters,
    validWordsCount,
    totalWordsCount,
    detailText,
  };
}
