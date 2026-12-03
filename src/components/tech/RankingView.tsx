"use client";

import { useCallback, useEffect, useState } from "react";
import { Maximize2, Minimize2, Radio, Trophy } from "lucide-react";
import {
  Alert,
  Badge,
  BrandLogo,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Table,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

export interface StandingRow {
  teamNumber: number;
  name: string;
  total: number;
  rank: number;
  activeMovements: number;
}

export interface RankingData {
  eventName: string;
  labels: {
    currency_short: string;
    team: string;
  };
  expectedMaxTotal: number;
  standings: StandingRow[];
}

export function RankingView({ initialData }: { initialData: RankingData }) {
  const [data, setData] = useState<RankingData>(initialData);
  const [bigScreen, setBigScreen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/tech/ranking", { cache: "no-store" });
      if (!res.ok) return;
      const next = (await res.json()) as RankingData;
      setData(next);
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

  const content = (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          {bigScreen ? <BrandLogo variant="mark" height={48} /> : null}
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                className={
                  bigScreen
                    ? "text-[var(--text-big-screen)] font-bold leading-tight text-[var(--color-text-primary)]"
                    : "text-[var(--text-xl)] font-bold text-[var(--color-text-primary)] sm:text-[var(--text-2xl)]"
                }
              >
                {bigScreen
                  ? `${data.eventName} — ${UI_TEXT.tech.ranking.title}`
                  : UI_TEXT.tech.ranking.title}
              </h1>
              <Badge variant="open">
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{UI_TEXT.tech.ranking.liveBadge}</span>
              </Badge>
            </div>
            <p className="text-[var(--text-sm)] text-[var(--color-text-muted)]">
              {UI_TEXT.tech.ranking.subtitle}
            </p>
          </div>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => setBigScreen((prev) => !prev)}
        >
          {bigScreen ? (
            <>
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
              <span>{UI_TEXT.tech.ranking.bigScreenExit}</span>
            </>
          ) : (
            <>
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
              <span>{UI_TEXT.tech.ranking.bigScreenEnable}</span>
            </>
          )}
        </Button>
      </div>

      <Card padding={bigScreen ? "lg" : "md"}>
        {!bigScreen ? (
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Trophy
                className="h-5 w-5 text-[var(--color-brand-cyan)]"
                aria-hidden="true"
              />
              <span>{UI_TEXT.tech.ranking.title}</span>
            </CardTitle>
            <CardDescription>
              {`Theoretical max: ${data.expectedMaxTotal} ${data.labels.currency_short}`}
            </CardDescription>
          </CardHeader>
        ) : null}

        {data.standings.length === 0 ? (
          <EmptyState title={UI_TEXT.common.noData} />
        ) : (
          <Table<StandingRow>
            rows={data.standings}
            getRowKey={(row) => row.teamNumber}
            bigScreen={bigScreen}
            caption={UI_TEXT.tech.ranking.title}
            columns={[
              {
                key: "rank",
                header: UI_TEXT.tech.ranking.rankHeader,
                cell: (row) => (
                  <span
                    className={`font-bold tabular-nums text-[var(--color-brand-cyan)] ${
                      bigScreen ? "text-[var(--text-2xl)] sm:text-[var(--text-big-screen)]" : ""
                    }`}
                  >
                    #{row.rank}
                  </span>
                ),
              },
              {
                key: "team",
                header: UI_TEXT.tech.ranking.teamHeader,
                cell: (row) => (
                  <span className="font-bold text-[var(--color-text-primary)]">
                    {formatTeamLabel(row.teamNumber, row.name)}
                  </span>
                ),
              },
              {
                key: "movements",
                header: UI_TEXT.tech.ranking.movementsHeader,
                cell: (row) => (
                  <span className="tabular-nums text-[var(--color-text-muted)]">
                    {row.activeMovements}
                  </span>
                ),
              },
              {
                key: "total",
                header: UI_TEXT.tech.ranking.totalHeader,
                align: "right",
                cell: (row) => (
                  <span
                    className={`font-bold tabular-nums text-[var(--color-brand-cyan)] ${
                      bigScreen ? "text-[var(--text-2xl)] sm:text-[var(--text-big-screen)]" : ""
                    }`}
                  >
                    {`${row.total} ${data.labels.currency_short}`}
                  </span>
                ),
              },
            ]}
          />
        )}
      </Card>
    </div>
  );

  if (bigScreen) {
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--color-background)] p-6 sm:p-10">
        <div className="mx-auto max-w-6xl">{content}</div>
      </div>
    );
  }

  return content;
}
