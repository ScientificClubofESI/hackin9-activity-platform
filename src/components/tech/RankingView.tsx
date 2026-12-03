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
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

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
      .channel("hackin-live")
      .on("broadcast", { event: "ranking_updated" }, () => {
        void refresh();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  const content = (
    <div className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {bigScreen ? <BrandLogo variant="mark" height={40} /> : null}
          <div>
            <div className="flex items-center gap-2">
              <h1
                className={
                  bigScreen
                    ? "text-2xl font-bold sm:text-4xl"
                    : "text-xl font-bold sm:text-2xl"
                }
              >
                {bigScreen ? `${data.eventName} — ${UI_TEXT.tech.ranking.title}` : UI_TEXT.tech.ranking.title}
              </h1>
              <Badge variant="cyan">
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{UI_TEXT.tech.ranking.liveBadge}</span>
              </Badge>
            </div>
            <p className="text-sm text-[var(--color-text-muted)]">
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
              <Trophy className="h-5 w-5 text-[var(--color-brand-cyan)]" aria-hidden="true" />
              <span>{UI_TEXT.tech.ranking.title}</span>
            </CardTitle>
            <CardDescription>
              {`Theoretical max: ${data.expectedMaxTotal} ${data.labels.currency_short}`}
            </CardDescription>
          </CardHeader>
        ) : null}

        {data.standings.length === 0 ? (
          <p className="text-sm text-[var(--color-text-muted)]">
            {UI_TEXT.common.noData}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--color-border-dark)] text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                  <th className="py-2.5 pr-4">{UI_TEXT.tech.ranking.rankHeader}</th>
                  <th className="py-2.5 pr-4">{UI_TEXT.tech.ranking.teamHeader}</th>
                  <th className="py-2.5 pr-4">{UI_TEXT.tech.ranking.movementsHeader}</th>
                  <th className="py-2.5 text-right">{UI_TEXT.tech.ranking.totalHeader}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border-dark)]">
                {data.standings.map((row) => (
                  <tr
                    key={row.teamNumber}
                    className={bigScreen ? "text-lg sm:text-2xl" : "text-sm sm:text-base"}
                  >
                    <td className="py-3 pr-4 font-bold text-[var(--color-brand-cyan)]">
                      #{row.rank}
                    </td>
                    <td className="py-3 pr-4 font-bold text-[var(--color-text-primary)]">
                      {`${row.teamNumber}. ${row.name}`}
                    </td>
                    <td className="py-3 pr-4 text-[var(--color-text-muted)]">
                      {row.activeMovements}
                    </td>
                    <td className="py-3 text-right font-bold text-[var(--color-brand-cyan)]">
                      {`${row.total} ${data.labels.currency_short}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
