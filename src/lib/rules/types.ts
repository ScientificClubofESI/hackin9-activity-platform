export type RuleType =
  | "member_validation"
  | "letters_words_counter"
  | "ranking"
  | "capped_counter";

export interface MemberValidationParams {
  participation_points: number;
  min_validated_members: number;
  completion_bonus: {
    top_n: number;
    points: number;
  };
  absence_points: number;
}

export interface MemberValidationInput {
  validatedCount: number;
  totalMembers: number;
  completionRank?: number | null;
}

export interface LettersWordsCounterParams {
  points_per_letter: number;
  points_per_word: number;
  floor_points: number;
  cap_points: number;
  absence_points: number;
}

export interface LettersWordsCounterInput {
  played: boolean;
  lettersCount: number;
  validWordsCount: number;
  words?: string[];
}

export interface RankingParams {
  podium_points: number[];
  participation_points: number;
  participation_default: "absent" | "present";
  absence_points: number;
  action_label?: string;
  custom?: boolean;
  created_by?: string;
  created_at?: string;
  hidden?: boolean;
}

export interface RankingInput {
  participated?: boolean;
  place?: number | null;
}

export type CappedCounterCapScope = "per_target" | "per_team";

export interface CappedCounterParams {
  points_per_unit: number;
  unit_label: string;
  max_units: number;
  cap_scope?: CappedCounterCapScope;
  cap_points: number;
  floor_points: number;
  targeted?: boolean;
  custom?: boolean;
  created_by?: string;
  created_at?: string;
  hidden?: boolean;
}

export interface CappedCounterInput {
  count: number;
}

export interface TargetedCounterCounts {
  [targetTeam: string]: number;
}

export type RuleParamsByType = {
  member_validation: MemberValidationParams;
  letters_words_counter: LettersWordsCounterParams;
  ranking: RankingParams;
  capped_counter: CappedCounterParams;
};

export type RuleInputByType = {
  member_validation: MemberValidationInput;
  letters_words_counter: LettersWordsCounterInput;
  ranking: RankingInput;
  capped_counter: CappedCounterInput;
};

export interface RuleComputationResult {
  value: number;
  detail: Record<string, unknown>;
}

export interface RuleBounds {
  min_points: number;
  max_points: number;
}

export interface RuleDefinition<T extends RuleType> {
  compute: (
    params: RuleParamsByType[T],
    input: RuleInputByType[T],
  ) => RuleComputationResult;
  bounds: (params: RuleParamsByType[T]) => RuleBounds;
}
