import { formatOrdinalPlace } from "@/lib/activities/rankingState";
import { isTargetedCappedCounter } from "./cappedCounter";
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
 * Formats the clean scale summary sentence for live pitch ranking activities.
 */
export function formatPitchRankingScale(
  p: RankingParams,
  currencyShort: string,
): string {
  const podiumText = p.podium_points
    .map((pts, i) => `${formatOrdinalPlace(i + 1)}: ${pts} ${currencyShort}`)
    .join(" · ");
  if (p.action_label?.trim()) {
    return `${podiumText} · Other teams: ${p.participation_points} ${currencyShort}`;
  }
  return `${podiumText} · Other teams that pitched: ${p.participation_points} ${currencyShort} · Teams that did not pitch: ${p.absence_points} ${currencyShort}`;
}

export function formatCappedCounterScale(
  p: CappedCounterParams,
  currencyShort: string,
  options?: { teamCount?: number },
): string {
  if (!isTargetedCappedCounter(p)) {
    if (p.max_units === 1) {
      return `${p.points_per_unit} ${currencyShort} when done · Max ${p.cap_points} ${currencyShort}`;
    }
    return `${p.points_per_unit} ${currencyShort} per success · Up to ${p.max_units} times per team · Max ${p.cap_points} ${currencyShort}`;
  }
  const scope = p.cap_scope ?? "per_team";
  if (scope === "per_target") {
    const teamCount = options?.teamCount;
    const targetSummary =
      teamCount !== undefined && teamCount > 1
        ? ` · max ${p.max_units * (teamCount - 1)} digits across ${teamCount - 1} target teams`
        : "";
    return `${p.points_per_unit} ${currencyShort} per ${p.unit_label} · up to ${p.max_units} digits per target team${targetSummary} · Cap ${p.cap_points} ${currencyShort} per target team`;
  }
  return `${p.points_per_unit} ${currencyShort} per ${p.unit_label} · up to ${p.max_units} digits · Cap ${p.cap_points} ${currencyShort} per team`;
}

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
      if (p.participation_default === "absent") {
        return formatPitchRankingScale(p, currencyShort);
      }
      const podiumText = p.podium_points
        .map((pts, i) => `#${i + 1}: ${pts}`)
        .join(" / ");
      return `${podiumText} ${currencyShort} · Participation: ${p.participation_points} ${currencyShort} (default: ${p.participation_default}) · Absent: ${p.absence_points} ${currencyShort}`;
    }
    case "capped_counter": {
      const p = params as CappedCounterParams;
      return formatCappedCounterScale(p, currencyShort);
    }
  }
}
