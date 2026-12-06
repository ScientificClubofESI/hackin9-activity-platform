import {
  boundsCappedCounter,
  computeCappedCounter,
} from "./cappedCounter";
import {
  boundsLettersWordsCounter,
  computeLettersWordsCounter,
} from "./lettersWordsCounter";
import {
  boundsMemberValidation,
  computeMemberValidation,
} from "./memberValidation";
import { boundsRanking, computeRanking } from "./ranking";
import type {
  RuleBounds,
  RuleComputationResult,
  RuleDefinition,
  RuleInputByType,
  RuleParamsByType,
  RuleType,
} from "./types";

export const RULE_REGISTRY: { [K in RuleType]: RuleDefinition<K> } = {
  member_validation: {
    compute: computeMemberValidation,
    bounds: boundsMemberValidation,
  },
  letters_words_counter: {
    compute: computeLettersWordsCounter,
    bounds: boundsLettersWordsCounter,
  },
  ranking: {
    compute: computeRanking,
    bounds: boundsRanking,
  },
  capped_counter: {
    compute: computeCappedCounter,
    bounds: boundsCappedCounter,
  },
};

export function computeActivityPoints<T extends RuleType>(
  ruleType: T,
  params: RuleParamsByType[T],
  input: RuleInputByType[T],
): RuleComputationResult {
  const definition = RULE_REGISTRY[ruleType];
  return definition.compute(params, input);
}

export function computeActivityBounds<T extends RuleType>(
  ruleType: T,
  params: RuleParamsByType[T],
  options?: { teamCount?: number },
): RuleBounds {
  if (ruleType === "capped_counter") {
    return boundsCappedCounter(params as RuleParamsByType["capped_counter"], options);
  }
  const definition = RULE_REGISTRY[ruleType];
  return definition.bounds(params);
}

export * from "./types";
export {
  boundsCappedCounter,
  computeCappedCounter,
  computeTargetedCounter,
  isTargetedCappedCounter,
  type TargetedCounterEntry,
  type TargetedCounterResult,
} from "./cappedCounter";
export {
  boundsLettersWordsCounter,
  computeLettersWords,
  computeLettersWordsCounter,
  normalizeLettersWordsParams,
  type ComputeLettersWordsInput,
  type ComputeLettersWordsResult,
  type WordEntryInput,
} from "./lettersWordsCounter";
export {
  boundsMemberValidation,
  computeCheckinStandings,
  computeMemberValidation,
  type CheckinMemberInput,
  type CheckinMemberState,
  type CheckinTeamInput,
  type CheckinTeamStanding,
  type CheckinTeamStatus,
  type CheckinValidationRecord,
} from "./memberValidation";
export {
  boundsRanking,
  computeRanking,
  computeRankingBatch,
  getRequiredPodiumPlaces,
  validateRankingCompletion,
  type RankingBatchEntry,
  type RankingTeamInput,
} from "./ranking";
