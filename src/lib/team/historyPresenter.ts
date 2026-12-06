import { formatOrdinalPlace } from "@/lib/activities/rankingState";
import { formatMovementDisplayTitle } from "@/lib/purchases/formatters";
import { isTargetedCappedCounter } from "@/lib/rules/cappedCounter";
import type { CappedCounterParams, RankingParams, RuleType } from "@/lib/rules/types";

export interface TeamHistoryActivityDef {
  id: string;
  name: string;
  sort_order: number;
  rule_type: RuleType;
  params?: unknown;
}

export interface RawTeamMovementRow {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  status: "active" | "cancelled";
  activity_id: string | null;
  label: string | null;
  title: string | null;
  result: Record<string, unknown> | null;
  entered_by: string;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
  replaces_id?: number | null;
}

export interface ActivityMovementDetail {
  id: number;
  kind: RawTeamMovementRow["kind"];
  points: number;
  status: "active" | "cancelled";
  label: string;
  resultText: string | null;
  techDetailText?: string | null;
  enteredBy: string;
  createdAt: string;
  cancelledBy: string | null;
  cancelledAt: string | null;
  replaces_id: number | null;
}

export interface TeamActivitySummaryRow {
  activityId: string;
  activityName: string;
  sortOrder: number;
  ruleType: RuleType;
  done: boolean;
  statusLabel: "Done" | "Not done";
  points: number;
  resultText: string;
  techDetailText?: string | null;
  movements: ActivityMovementDetail[];
}

export interface TeamOtherEntryRow {
  id: number;
  kind: RawTeamMovementRow["kind"];
  title: string;
  detailText: string | null;
  points: number;
  status: "active" | "cancelled";
  enteredBy: string;
  createdAt: string;
  cancelledBy: string | null;
  cancelledAt: string | null;
  replaces_id: number | null;
}

export interface TeamHistoryViewModel {
  activities: TeamActivitySummaryRow[];
  otherEntries: TeamOtherEntryRow[];
}

/**
 * Formats an English result summary strictly from rule_type + result jsonb.
 */
export function formatActivityResultText(
  ruleType: RuleType,
  result: Record<string, unknown> | null | undefined,
  params?: unknown,
): string | null {
  if (!result || Object.keys(result).length === 0) return null;

  switch (ruleType) {
    case "member_validation": {
      const validated =
        typeof result.validatedCount === "number"
          ? result.validatedCount
          : null;
      const total =
        typeof result.totalMembers === "number" ? result.totalMembers : null;
      const bonusRank =
        typeof result.bonusRank === "number"
          ? result.bonusRank
          : typeof result.completionRank === "number"
            ? result.completionRank
            : null;
      const isComplete =
        result.status === "complete" ||
        (validated !== null && total !== null && total > 0 && validated === total);

      if (isComplete) {
        return bonusRank !== null
          ? `Complete, ${formatOrdinalPlace(bonusRank)}`
          : "Complete";
      }
      if (validated !== null && total !== null) {
        return `Arrived, ${validated}/${total} members`;
      }
      return null;
    }

    case "letters_words_counter": {
      const letters =
        typeof result.lettersCount === "number" ? result.lettersCount : null;
      const words =
        typeof result.validWordsCount === "number"
          ? result.validWordsCount
          : null;
      if (letters !== null && words !== null) {
        const letterWord = letters === 1 ? "letter" : "letters";
        const wordWord = words === 1 ? "valid word" : "valid words";
        return `${letters} ${letterWord}, ${words} ${wordWord}`;
      }
      return null;
    }

    case "ranking": {
      if (typeof result.place === "number") {
        return `${formatOrdinalPlace(result.place)} place`;
      }
      const rParams =
        params && typeof params === "object"
          ? (params as Partial<RankingParams>)
          : null;
      if (result.status === "pitched") {
        const label =
          typeof result.actionLabel === "string" && result.actionLabel.trim()
            ? result.actionLabel.trim()
            : typeof rParams?.action_label === "string" &&
                rParams.action_label.trim()
              ? rParams.action_label.trim()
              : "Pitched";
        return label;
      }
      if (result.participated !== false) {
        return "Participated";
      }
      return "Absent";
    }

    case "capped_counter": {
      const cParams =
        params && typeof params === "object"
          ? (params as Partial<CappedCounterParams>)
          : null;
      const isTargeted =
        "digitsByTarget" in result ||
        "unassignedDigits" in result ||
        result.targeted === true ||
        (result.targeted !== false &&
          (cParams
            ? isTargetedCappedCounter(cParams as CappedCounterParams)
            : true));

      const count =
        typeof result.totalDigits === "number"
          ? result.totalDigits
          : typeof result.digits === "number"
            ? result.digits
            : typeof result.count === "number"
              ? result.count
              : null;

      if (count !== null) {
        if (isTargeted && result.targeted !== false) {
          const unit = count === 1 ? "digit" : "digits";
          return `${count} ${unit} found`;
        }
        if (cParams?.max_units === 1 || result.unitLabel === "completion") {
          return "Done";
        }
        return `${count} ${count === 1 ? "time" : "times"}`;
      }
      return null;
    }
  }
}

/**
 * Formats tech-only movement breakdown details (per-target digit breakdown +
 * earned-points ceiling computed vs stored comparison). Must NEVER be exposed
 * on team-facing `/team` responses.
 */
export function formatTechMovementBreakdown(
  ruleType: RuleType,
  result: Record<string, unknown> | null | undefined,
  storedPoints: number,
  teamNamesByNumber?: Map<number, string>,
): string | null {
  if (!result || Object.keys(result).length === 0) return null;

  const parts: string[] = [];

  if (ruleType === "capped_counter") {
    const rawTargets = result.digitsByTarget;
    if (rawTargets && typeof rawTargets === "object" && !Array.isArray(rawTargets)) {
      const targetEntries = Object.entries(rawTargets as Record<string, unknown>)
        .map(([k, v]) => [Number(k), typeof v === "number" ? v : 0] as const)
        .filter(([num, count]) => Number.isInteger(num) && num > 0 && count > 0)
        .sort((a, b) => a[0] - b[0]);

      if (targetEntries.length > 0) {
        const formattedTargets = targetEntries.map(([num, count]) => {
          const name = teamNamesByNumber?.get(num);
          const label = name ? `${num} · ${name}` : `Team ${num}`;
          return `→ ${label}: ${count} ${count === 1 ? "digit" : "digits"}`;
        });
        parts.push(formattedTargets.join(" · "));
      }
    }

    if (typeof result.unassignedDigits === "number" && result.unassignedDigits > 0) {
      const n = result.unassignedDigits;
      parts.push(`Not specified: ${n} ${n === 1 ? "digit" : "digits"}`);
    }
  }

  if (
    Boolean(result.ceilingCapped || result.capped) &&
    typeof result.computedPoints === "number" &&
    result.computedPoints !== storedPoints
  ) {
    const ceilingSuffix =
      typeof result.earnedCeiling === "number"
        ? ` (ceiling ${result.earnedCeiling} reached)`
        : "";
    parts.push(
      `Stored ${storedPoints}, computed ${result.computedPoints}${ceilingSuffix}`,
    );
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

export function formatOtherEntryDetail(
  row: RawTeamMovementRow,
): string | null {
  const result = row.result ?? {};
  if (row.kind === "slot_purchase" && typeof result.startTime === "string") {
    return `Start time: ${result.startTime}`;
  }
  if (
    row.kind === "time_purchase" &&
    typeof result.previousSeconds === "number" &&
    result.previousSeconds > 0
  ) {
    return `Upgraded from +${result.previousSeconds} s`;
  }
  if (row.kind === "transfer" && typeof result.digitPosition === "number") {
    return row.points < 0
      ? `Paid for digit #${result.digitPosition}`
      : `Received for digit #${result.digitPosition}`;
  }
  if (row.kind === "manual" && row.label) {
    return "Manual adjustment";
  }
  return null;
}

/**
 * Builds the CDC-compliant team history view model:
 * 1) One summary row per configured activity (in sort order), including "Not done" rows
 * 2) Chronological non-activity entries (manual additions, slot/time purchases, exchanges)
 * Team mode filters out cancelled movements; tech mode preserves them dimmed.
 */
export function buildTeamHistoryViewModel(input: {
  activities: TeamHistoryActivityDef[];
  movements: RawTeamMovementRow[];
  includeCancelled: boolean;
  includeTechDetails?: boolean;
  teamNamesByNumber?: Map<number, string>;
}): TeamHistoryViewModel {
  const visibleMovements = input.includeCancelled
    ? input.movements
    : input.movements.filter((m) => m.status === "active");

  const sortedActivities = [...input.activities].sort(
    (a, b) => a.sort_order - b.sort_order,
  );
  const activityIds = new Set(sortedActivities.map((a) => a.id));

  const activitySummaries: TeamActivitySummaryRow[] = sortedActivities.map(
    (act) => {
      const linked = visibleMovements.filter((m) => m.activity_id === act.id);
      const activeLinked = linked.filter((m) => m.status === "active");
      const activePoints = activeLinked.reduce((sum, m) => sum + m.points, 0);

      const primaryActive =
        activeLinked.find((m) => m.kind === "activity") ?? activeLinked[0];
      const primaryAny =
        primaryActive ?? linked.find((m) => m.kind === "activity") ?? linked[0];

      const formattedResult = primaryActive
        ? formatActivityResultText(act.rule_type, primaryActive.result, act.params)
        : null;

      const done = activeLinked.length > 0;
      const resultText = done
        ? (formattedResult ??
          (primaryActive?.kind === "manual"
            ? (primaryActive.label ?? "Manual entry")
            : "Recorded"))
        : linked.length > 0
          ? "Not done (cancelled)"
          : "Not done";

      const includeTechDetails = Boolean(input.includeTechDetails);
      const movements: ActivityMovementDetail[] = linked.map((m) => ({
        id: m.id,
        kind: m.kind,
        points: m.points,
        status: m.status,
        label:
          m.kind === "manual"
            ? (m.label ?? "Manual entry")
            : act.name,
        resultText:
          m.kind === "activity"
            ? formatActivityResultText(act.rule_type, m.result, act.params)
            : null,
        ...(includeTechDetails && m.kind === "activity"
          ? {
              techDetailText: formatTechMovementBreakdown(
                act.rule_type,
                m.result,
                m.points,
                input.teamNamesByNumber,
              ),
            }
          : {}),
        enteredBy: m.entered_by,
        createdAt: m.created_at,
        cancelledBy: m.cancelled_by,
        cancelledAt: m.cancelled_at,
        replaces_id: m.replaces_id ?? null,
      }));

      const primaryTechDetail =
        includeTechDetails && primaryActive?.kind === "activity"
          ? formatTechMovementBreakdown(
              act.rule_type,
              primaryActive.result,
              primaryActive.points,
              input.teamNamesByNumber,
            )
          : null;

      return {
        activityId: act.id,
        activityName: act.name,
        sortOrder: act.sort_order,
        ruleType: act.rule_type,
        done,
        statusLabel: done ? "Done" : "Not done",
        points: done ? activePoints : (primaryAny ? 0 : 0),
        resultText,
        ...(primaryTechDetail ? { techDetailText: primaryTechDetail } : {}),
        movements,
      };
    },
  );

  const otherEntries: TeamOtherEntryRow[] = visibleMovements
    .filter((m) => !m.activity_id || !activityIds.has(m.activity_id))
    .map((m) => ({
      id: m.id,
      kind: m.kind,
      title: formatMovementDisplayTitle(m.kind, m.label ?? m.title, m.result),
      detailText: formatOtherEntryDetail(m),
      points: m.points,
      status: m.status,
      enteredBy: m.entered_by,
      createdAt: m.created_at,
      cancelledBy: m.cancelled_by,
      cancelledAt: m.cancelled_at,
      replaces_id: m.replaces_id ?? null,
    }));

  return {
    activities: activitySummaries,
    otherEntries,
  };
}
