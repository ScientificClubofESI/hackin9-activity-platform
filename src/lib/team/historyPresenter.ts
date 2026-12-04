import { formatOrdinalPlace } from "@/lib/activities/rankingState";
import { formatMovementDisplayTitle } from "@/lib/purchases/formatters";
import type { RuleType } from "@/lib/rules/types";

export interface TeamHistoryActivityDef {
  id: string;
  name: string;
  sort_order: number;
  rule_type: RuleType;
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
      if (result.status === "pitched") {
        return "Pitched";
      }
      if (result.participated !== false) {
        return "Participated";
      }
      return "Absent";
    }

    case "capped_counter": {
      const digits =
        typeof result.digits === "number"
          ? result.digits
          : typeof result.count === "number"
            ? result.count
            : null;
      if (digits !== null) {
        const unit = digits === 1 ? "digit" : "digits";
        return `${digits} ${unit}`;
      }
      return null;
    }
  }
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
        ? formatActivityResultText(act.rule_type, primaryActive.result)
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
            ? formatActivityResultText(act.rule_type, m.result)
            : null,
        enteredBy: m.entered_by,
        createdAt: m.created_at,
        cancelledBy: m.cancelled_by,
        cancelledAt: m.cancelled_at,
        replaces_id: m.replaces_id ?? null,
      }));

      return {
        activityId: act.id,
        activityName: act.name,
        sortOrder: act.sort_order,
        ruleType: act.rule_type,
        done,
        statusLabel: done ? "Done" : "Not done",
        points: done ? activePoints : (primaryAny ? 0 : 0),
        resultText,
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
