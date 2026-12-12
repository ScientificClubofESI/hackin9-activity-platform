import { formatDurationText } from "@/lib/purchases/formatters";

export interface EvaluationClientConfig {
  enabled: boolean;
  scale: { min: number; max: number };
  justification: { min_length: number; max_length: number };
  oneSubmissionPerDevice: boolean;
}

/**
 * Counts Unicode code points (not UTF-16 code units or UTF-8 bytes).
 */
export function countUnicodeCharacters(text: string): number {
  return Array.from(text).length;
}

export interface ValidationEvaluationInputResult {
  ok: true;
  trimmedJustification: string;
}

export function validateEvaluationSubmission(
  input: {
    teamNumber: unknown;
    score: unknown;
    justification: unknown;
  },
  config: {
    scale: { min: number; max: number };
    justification: { min_length: number; max_length: number };
  },
):
  | ValidationEvaluationInputResult
  | { ok: false; error: string } {
  if (
    typeof input.teamNumber !== "number" ||
    !Number.isInteger(input.teamNumber) ||
    input.teamNumber <= 0
  ) {
    return { ok: false, error: "Valid team number is required." };
  }

  if (
    typeof input.score !== "number" ||
    !Number.isInteger(input.score) ||
    input.score < config.scale.min ||
    input.score > config.scale.max
  ) {
    return {
      ok: false,
      error: `Score must be an integer between ${config.scale.min} and ${config.scale.max}.`,
    };
  }

  if (typeof input.justification !== "string") {
    return { ok: false, error: "Justification text is required." };
  }

  const trimmed = input.justification.trim();
  const charCount = countUnicodeCharacters(trimmed);

  if (
    charCount === 0 ||
    charCount < config.justification.min_length ||
    charCount > config.justification.max_length
  ) {
    return {
      ok: false,
      error: `Justification must be between ${config.justification.min_length} and ${config.justification.max_length} characters (currently ${charCount}).`,
    };
  }

  return { ok: true, trimmedJustification: trimmed };
}

export interface EvaluationStatDistributionItem {
  score: number;
  count: number;
}

export interface TeamEvaluationStats {
  totalCount: number;
  visibleCount: number;
  hiddenCount: number;
  averageScore: number | null;
  distribution: EvaluationStatDistributionItem[];
}

export function computeTeamEvaluationStats(
  scores: Array<{ score: number; hidden: boolean }>,
  scale: { min: number; max: number },
): TeamEvaluationStats {
  const counts = new Map<number, number>();
  for (let s = scale.min; s <= scale.max; s++) {
    counts.set(s, 0);
  }

  let sum = 0;
  let hiddenCount = 0;

  for (const item of scores) {
    sum += item.score;
    if (item.hidden) hiddenCount += 1;
    if (counts.has(item.score)) {
      counts.set(item.score, (counts.get(item.score) ?? 0) + 1);
    }
  }

  const totalCount = scores.length;
  const distribution: EvaluationStatDistributionItem[] = [];
  for (let s = scale.min; s <= scale.max; s++) {
    distribution.push({ score: s, count: counts.get(s) ?? 0 });
  }

  return {
    totalCount,
    visibleCount: totalCount - hiddenCount,
    hiddenCount,
    averageScore:
      totalCount > 0 ? Math.round((sum / totalCount) * 100) / 100 : null,
    distribution,
  };
}

export function formatGrantedTime(
  baseMinutes: number,
  extraSeconds: number,
): string {
  if (!Number.isFinite(extraSeconds) || extraSeconds <= 0) {
    return `${baseMinutes} min`;
  }
  const baseSeconds = Math.max(0, Math.round(baseMinutes * 60));
  const addedLabel = formatDurationText(extraSeconds);
  const totalLabel = formatDurationText(baseSeconds + extraSeconds);
  return `${baseMinutes} min + ${addedLabel} (${totalLabel})`;
}
