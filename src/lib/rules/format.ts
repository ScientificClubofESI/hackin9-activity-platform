import type {
  CappedCounterParams,
  LettersWordsCounterParams,
  MemberValidationParams,
  RankingParams,
  RuleType,
} from "./types";

export const RULE_TYPE_LABELS: Record<RuleType, string> = {
  member_validation: "Member Validation",
  letters_words_counter: "Letters & Words Counter",
  ranking: "Ranking",
  capped_counter: "Capped Counter",
};

/**
 * Formats a human-readable scale/barème summary strictly from activity params.
 */
export function formatActivityScale(
  ruleType: RuleType,
  params: unknown,
  currencyShort: string,
): string {
  switch (ruleType) {
    case "member_validation": {
      const p = params as MemberValidationParams;
      return `${p.participation_points} ${currencyShort} from ${p.min_validated_members}+ validated member(s) · +${p.completion_bonus.points} ${currencyShort} bonus for first ${p.completion_bonus.top_n} complete teams · Absent: ${p.absence_points} ${currencyShort}`;
    }
    case "letters_words_counter": {
      const p = params as LettersWordsCounterParams;
      return `${p.points_per_letter} ${currencyShort}/letter + ${p.points_per_word} ${currencyShort}/word · Floor ${p.floor_points} ${currencyShort} (played) · Cap ${p.cap_points} ${currencyShort} · Absent: ${p.absence_points} ${currencyShort}`;
    }
    case "ranking": {
      const p = params as RankingParams;
      const podiumText = p.podium_points
        .map((pts, i) => `#${i + 1}: ${pts}`)
        .join(" / ");
      return `${podiumText} ${currencyShort} · Participation: ${p.participation_points} ${currencyShort} (default: ${p.participation_default}) · Absent: ${p.absence_points} ${currencyShort}`;
    }
    case "capped_counter": {
      const p = params as CappedCounterParams;
      return `${p.points_per_unit} ${currencyShort} per ${p.unit_label} (max ${p.max_units}) · Floor ${p.floor_points} ${currencyShort} · Cap ${p.cap_points} ${currencyShort}`;
    }
  }
}
