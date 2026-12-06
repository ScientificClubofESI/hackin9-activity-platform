import { z } from "zod";
import {
  cappedCounterParamsSchema,
  memberValidationParamsSchema,
  rankingParamsSchema,
} from "@/lib/config/schema";
import {
  computeActivityBounds,
  type CappedCounterParams,
  type RankingParams,
  type RuleBounds,
  type RuleParamsByType,
  type RuleType,
} from "@/lib/rules";

export const CUSTOM_ACTIVITY_ID_PREFIX = "custom_";
export const ACTIVITY_NAME_MIN_CHARS = 2;
export const ACTIVITY_NAME_MAX_CHARS = 40;
export const ACTION_LABEL_MIN_CHARS = 2;
export const ACTION_LABEL_MAX_CHARS = 16;
export const DEFAULT_CUSTOM_ACTION_LABEL = "Participated";
export const MAX_CUSTOM_POINTS = 1000;
export const MAX_SIMPLE_MAX_UNITS = 10;

export const RULE_INPUT_MODES: Record<RuleType, string> = {
  member_validation: "member_validation_table",
  letters_words_counter: "counter_and_word_list",
  ranking: "ranking_podium",
  capped_counter: "counter",
};

const lettersWordsSchema = z
  .object({
    points_per_letter: z.number().int().min(0),
    points_per_word: z.number().int().min(0),
    floor_points: z.number().int().min(0),
    cap_points: z.number().int().min(0),
    absence_points: z.number().int().min(0),
  })
  .refine((p) => p.cap_points >= p.floor_points);

/**
 * Allowed activity name characters:
 * letters of any script (`\p{L}` + combining marks `\p{M}`), digits (`\p{N}`),
 * spaces, and `- _ . ' & !`.
 */
const ACTIVITY_NAME_PATTERN = /^[\p{L}\p{M}\p{N} \-_.&'!]+$/u;
const ACTION_LABEL_PATTERN = /^[\p{L}\p{M}\p{N} \-_.&'!]+$/u;

export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

export function normalizeActivityName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").normalize("NFC");
}

export function normalizeActionLabel(raw: string | undefined | null): string {
  const normalized = normalizeActivityName(raw ?? "");
  return normalized.length > 0 ? normalized : DEFAULT_CUSTOM_ACTION_LABEL;
}

/**
 * Case-insensitive and accent-insensitive comparison key for uniqueness checks
 * across all activities (Latin, Arabic, digits, punctuation).
 */
export function normalizeActivityNameCompareKey(raw: string): string {
  return normalizeActivityName(raw)
    .normalize("NFD")
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, "")
    .normalize("NFC")
    .toLocaleLowerCase("en");
}

export function validateActivityName(raw: string): {
  ok: true;
  normalized: string;
} | {
  ok: false;
  error: string;
} {
  const normalized = normalizeActivityName(raw);
  const len = countCodePoints(normalized);
  if (len < ACTIVITY_NAME_MIN_CHARS || len > ACTIVITY_NAME_MAX_CHARS) {
    return {
      ok: false,
      error: `Activity name must be between ${ACTIVITY_NAME_MIN_CHARS} and ${ACTIVITY_NAME_MAX_CHARS} characters.`,
    };
  }
  if (!ACTIVITY_NAME_PATTERN.test(normalized)) {
    return {
      ok: false,
      error:
        "Activity name may contain letters, digits, spaces, and - _ . ' & ! only.",
    };
  }
  return { ok: true, normalized };
}

export function validateActionLabel(raw: string | undefined): {
  ok: true;
  normalized: string;
} | {
  ok: false;
  error: string;
} {
  const normalized = normalizeActionLabel(raw);
  const len = countCodePoints(normalized);
  if (len < ACTION_LABEL_MIN_CHARS || len > ACTION_LABEL_MAX_CHARS) {
    return {
      ok: false,
      error: `Action label must be between ${ACTION_LABEL_MIN_CHARS} and ${ACTION_LABEL_MAX_CHARS} characters.`,
    };
  }
  if (!ACTION_LABEL_PATTERN.test(normalized)) {
    return {
      ok: false,
      error:
        "Action label may contain letters, digits, spaces, and - _ . ' & ! only.",
    };
  }
  return { ok: true, normalized };
}

export function isCustomActivityRecord(
  id: string,
  params: unknown,
): boolean {
  if (id.startsWith(CUSTOM_ACTIVITY_ID_PREFIX)) return true;
  if (params && typeof params === "object" && !Array.isArray(params)) {
    return (params as { custom?: unknown }).custom === true;
  }
  return false;
}

export function isActivityHidden(params: unknown): boolean {
  if (params && typeof params === "object" && !Array.isArray(params)) {
    return (params as { hidden?: unknown }).hidden === true;
  }
  return false;
}

export function isActivityScreenReady(
  ruleType: RuleType,
  params: unknown,
): boolean {
  switch (ruleType) {
    case "member_validation":
      return memberValidationParamsSchema.safeParse(params).success;
    case "letters_words_counter":
      return lettersWordsSchema.safeParse(params).success;
    case "ranking":
      return rankingParamsSchema.safeParse(params).success;
    case "capped_counter":
      return cappedCounterParamsSchema.safeParse(params).success;
    default:
      return false;
  }
}

export function computeBoundsForRule<T extends RuleType>(
  ruleType: T,
  params: RuleParamsByType[T],
  options?: { teamCount?: number },
): RuleBounds {
  return computeActivityBounds(ruleType, params, options);
}

export const customRankingInputSchema = z.object({
  kind: z.literal("ranking"),
  place1: z.number().int().min(0).max(MAX_CUSTOM_POINTS),
  place2: z.number().int().min(0).max(MAX_CUSTOM_POINTS),
  place3: z.number().int().min(0).max(MAX_CUSTOM_POINTS),
  others: z.number().int().min(0).max(MAX_CUSTOM_POINTS),
  actionLabel: z.string().optional(),
});

export const customSimplePointsInputSchema = z.object({
  kind: z.literal("simple"),
  pointsPerSuccess: z.number().int().min(1).max(MAX_CUSTOM_POINTS),
  maxSuccesses: z
    .number()
    .int()
    .min(1)
    .max(MAX_SIMPLE_MAX_UNITS)
    .default(1),
});

export const createCustomActivityPayloadSchema = z.object({
  organizer: z.string().trim().min(1, "Select the active organizer first."),
  name: z.string(),
  spec: z.discriminatedUnion("kind", [
    customRankingInputSchema,
    customSimplePointsInputSchema,
  ]),
});

export type CustomActivitySpec = z.infer<
  typeof createCustomActivityPayloadSchema
>["spec"];

export const patchCustomActivityPayloadSchema = z
  .object({
    organizer: z.string().trim().min(1, "Select the active organizer first."),
    name: z.string().optional(),
    spec: z
      .discriminatedUnion("kind", [
        customRankingInputSchema,
        customSimplePointsInputSchema,
      ])
      .optional(),
    hidden: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.name !== undefined || d.spec !== undefined || d.hidden !== undefined,
    { message: "At least one update field (name, spec, or hidden) is required." },
  );

export function hasNonDescendingRankingOrder(spec: {
  place1: number;
  place2: number;
  place3: number;
}): boolean {
  return spec.place1 >= spec.place2 && spec.place2 >= spec.place3;
}

export function buildCustomActivityDefinition(input: {
  spec: CustomActivitySpec;
  organizer: string;
  createdAt?: string;
  hidden?: boolean;
}): {
  ruleType: "ranking" | "capped_counter";
  inputMode: string;
  params: RankingParams | CappedCounterParams;
  bounds: RuleBounds;
} {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const hidden = Boolean(input.hidden);

  if (input.spec.kind === "ranking") {
    const labelCheck = validateActionLabel(input.spec.actionLabel);
    if (!labelCheck.ok) {
      throw new Error(labelCheck.error);
    }
    const params: RankingParams = {
      podium_points: [input.spec.place1, input.spec.place2, input.spec.place3],
      participation_points: input.spec.others,
      participation_default: "absent",
      absence_points: 0,
      action_label: labelCheck.normalized,
      custom: true,
      created_by: input.organizer,
      created_at: createdAt,
      hidden,
    };
    return {
      ruleType: "ranking",
      inputMode: RULE_INPUT_MODES.ranking,
      params,
      bounds: computeBoundsForRule("ranking", params),
    };
  }

  const params: CappedCounterParams = {
    points_per_unit: input.spec.pointsPerSuccess,
    unit_label: input.spec.maxSuccesses === 1 ? "completion" : "time",
    max_units: input.spec.maxSuccesses,
    cap_scope: "per_team",
    cap_points: input.spec.pointsPerSuccess * input.spec.maxSuccesses,
    floor_points: 0,
    targeted: false,
    custom: true,
    created_by: input.organizer,
    created_at: createdAt,
    hidden,
  };
  return {
    ruleType: "capped_counter",
    inputMode: RULE_INPUT_MODES.capped_counter,
    params,
    bounds: computeBoundsForRule("capped_counter", params),
  };
}
