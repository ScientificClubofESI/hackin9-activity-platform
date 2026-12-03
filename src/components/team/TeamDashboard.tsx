"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, History, Users } from "lucide-react";
import {
  Alert,
  Badge,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Table,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import {
  formatExtraTimeDuration,
  formatMovementDisplayTitle,
  formatSlotStartTime,
} from "@/lib/purchases/formatters";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

interface TeamHistoryRow {
  id: number;
  team_number: number;
  kind: "activity" | "slot_purchase" | "time_purchase" | "transfer" | "manual";
  points: number;
  status: "active" | "cancelled";
  title: string | null;
  result: Record<string, unknown> | null;
  entered_by: string;
  created_at: string;
  cancelled_by: string | null;
  cancelled_at: string | null;
}

interface TeamHistoryPayload {
  eventName: string;
  labels: {
    currency_short: string;
    currency_name: string;
    team: string;
  };
  team: { number: number; name: string };
  members: Array<{ id: number; name: string }>;
  total: number;
  history: TeamHistoryRow[];
}

function formatKindLabel(kind: TeamHistoryRow["kind"]): string {
  switch (kind) {
    case "slot_purchase":
    case "time_purchase":
      return UI_TEXT.team.purchaseLabel;
    case "transfer":
      return UI_TEXT.team.transferLabel;
    case "manual":
      return UI_TEXT.team.manualEntryLabel;
    case "activity":
    default:
      return "Activity";
  }
}

function formatResultSummary(result: Record<string, unknown> | null): string | null {
  if (!result || Object.keys(result).length === 0) return null;
  if (
    typeof result.lettersCount === "number" &&
    typeof result.validWordsCount === "number"
  ) {
    return `${result.lettersCount} letters, ${result.validWordsCount} words`;
  }
  if (
    typeof result.validatedCount === "number" &&
    typeof result.totalMembers === "number"
  ) {
    return `${result.validatedCount}/${result.totalMembers} members validated`;
  }
  if (typeof result.place === "number") {
    return `Place #${result.place}`;
  }
  if (typeof result.slotNumber === "number") {
    const start =
      typeof result.startTime === "string"
        ? ` (${formatSlotStartTime(result.startTime)})`
        : "";
    return `Slot #${result.slotNumber}${start}`;
  }
  if (typeof result.addedSeconds === "number") {
    const prev =
      typeof result.previousSeconds === "number" && result.previousSeconds > 0
        ? ` (upgrade from ${formatExtraTimeDuration(result.previousSeconds)})`
        : "";
    return `${formatExtraTimeDuration(result.addedSeconds)}${prev}`;
  }
  if (
    typeof result.relatedTeamNumber === "number" &&
    typeof result.digitPosition === "number"
  ) {
    const teamName =
      typeof result.relatedTeamName === "string"
        ? result.relatedTeamName
        : `Team ${result.relatedTeamNumber}`;
    const label = formatTeamLabel(result.relatedTeamNumber, teamName);
    return result.role === "buyer"
      ? `Seller: ${label} · Digit #${result.digitPosition}`
      : `Buyer: ${label} · Digit #${result.digitPosition}`;
  }
  if (typeof result.count === "number") {
    return `${result.count} correct`;
  }
  return null;
}

export function TeamDashboard({
  initialData,
}: {
  initialData: TeamHistoryPayload;
}) {
  const [data, setData] = useState<TeamHistoryPayload>(initialData);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/team/history", { cache: "no-store" });
      if (!res.ok) return;
      const payload = (await res.json()) as TeamHistoryPayload;
      setData(payload);
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "ranking_updated" }, () => {
        void refresh();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>
              {formatTeamLabel(data.team.number, data.team.name)}
            </CardTitle>
            <Badge variant="cyan">
              {`${data.total} ${data.labels.currency_short}`}
            </Badge>
          </div>
          <CardDescription>{UI_TEXT.team.pageTitle}</CardDescription>
        </CardHeader>

        <div className="flex flex-wrap items-center gap-2 text-[var(--text-sm)] text-[var(--color-text-muted)]">
          <Users
            className="h-4 w-4 text-[var(--color-brand-cyan)]"
            aria-hidden="true"
          />
          <span className="font-bold text-[var(--color-text-primary)]">
            {UI_TEXT.team.membersLabel}:
          </span>
          <span>{data.members.map((m) => m.name).join(", ")}</span>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{UI_TEXT.team.historyTitle}</CardTitle>
        </CardHeader>

        {data.history.length === 0 ? (
          <EmptyState
            icon={<History className="h-7 w-7" aria-hidden="true" />}
            title={UI_TEXT.team.historyEmpty}
          />
        ) : (
          <Table<TeamHistoryRow>
            rows={data.history}
            getRowKey={(row) => row.id}
            caption={UI_TEXT.team.historyTitle}
            expandLabel="Show entry details"
            renderExpandedRow={(item) => {
              const summary = formatResultSummary(item.result);
              return (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[var(--text-xs)] text-[var(--color-text-muted)]">
                  <span>
                    {UI_TEXT.team.resultLabel}: {summary ?? UI_TEXT.common.none}
                  </span>
                  <span>Entered by: {item.entered_by}</span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {new Date(item.created_at).toLocaleString("en-GB", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </span>
                  {item.status === "cancelled" && item.cancelled_by ? (
                    <span>Cancelled by: {item.cancelled_by}</span>
                  ) : null}
                </div>
              );
            }}
            columns={[
              {
                key: "title",
                header: "Entry",
                cell: (item) => (
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`font-bold ${
                        item.status === "cancelled"
                          ? "line-through text-[var(--color-text-muted)]"
                          : "text-[var(--color-text-primary)]"
                      }`}
                    >
                      {formatMovementDisplayTitle(
                        item.kind,
                        item.title,
                        item.result,
                      )}
                    </span>
                    <Badge variant="muted">{formatKindLabel(item.kind)}</Badge>
                    {item.status === "cancelled" ? (
                      <Badge variant="danger">{UI_TEXT.team.cancelledBadge}</Badge>
                    ) : null}
                  </div>
                ),
              },
              {
                key: "points",
                header: data.labels.currency_short,
                align: "right",
                cell: (item) => {
                  const isCancelled = item.status === "cancelled";
                  const sign = item.points > 0 ? "+" : "";
                  return (
                    <span
                      className={`font-bold tabular-nums ${
                        isCancelled
                          ? "line-through text-[var(--color-text-muted)]"
                          : item.points >= 0
                            ? "text-[var(--color-brand-cyan)]"
                            : "text-[var(--color-text-primary)]"
                      }`}
                    >
                      {`${sign}${item.points} ${data.labels.currency_short}`}
                    </span>
                  );
                },
              },
            ]}
          />
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[var(--color-border-dark)] pt-4">
          <span className="text-[var(--text-base)] font-bold text-[var(--color-text-primary)]">
            {UI_TEXT.team.totalLabel}
          </span>
          <span className="text-[var(--text-2xl)] font-bold tabular-nums text-[var(--color-brand-cyan)]">
            {`${data.total} ${data.labels.currency_short}`}
          </span>
        </div>
      </Card>
    </div>
  );
}
