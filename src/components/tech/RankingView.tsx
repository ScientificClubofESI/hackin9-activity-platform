"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Expand,
  Maximize2,
  Minimize2,
  Radio,
  Shrink,
  Trophy,
  WifiOff,
} from "lucide-react";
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
  Spinner,
  Table,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import {
  sortGlobalStandings,
  type StandingRow,
} from "@/lib/ranking/utils";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

export interface RankingData {
  eventName: string;
  labels: {
    currency_short: string;
    team: string;
  };
  expectedMaxTotal: number;
  standings: StandingRow[];
}

export function RankingView({
  initialData,
  initialBigScreen = false,
}: {
  initialData: RankingData;
  initialBigScreen?: boolean;
}) {
  const [data, setData] = useState<RankingData>(() => ({
    ...initialData,
    standings: sortGlobalStandings(initialData.standings),
  }));
  const [bigScreen, setBigScreen] = useState(initialBigScreen);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [connectionState, setConnectionState] = useState<
    "live" | "reconnecting"
  >("live");
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [highlightedTeams, setHighlightedTeams] = useState<Set<number>>(
    () => new Set(),
  );

  const prevTotalsRef = useRef<Map<number, number>>(
    new Map(initialData.standings.map((s) => [s.teamNumber, s.total])),
  );
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    function onFullscreenChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/tech/ranking", { cache: "no-store" });
      if (!res.ok) {
        setError("Failed to refresh ranking.");
        return;
      }
      const nextRaw = (await res.json()) as RankingData;
      const nextStandings = sortGlobalStandings(nextRaw.standings);

      const changed = new Set<number>();
      for (const row of nextStandings) {
        const prevTotal = prevTotalsRef.current.get(row.teamNumber);
        if (prevTotal !== undefined && prevTotal !== row.total) {
          changed.add(row.teamNumber);
        }
      }
      prevTotalsRef.current = new Map(
        nextStandings.map((s) => [s.teamNumber, s.total]),
      );

      if (changed.size > 0) {
        setHighlightedTeams(changed);
        if (highlightTimerRef.current) {
          clearTimeout(highlightTimerRef.current);
        }
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedTeams(new Set());
        }, 2000);
      }

      setData({ ...nextRaw, standings: nextStandings });
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "ranking_updated" }, () => {
        void refresh();
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setConnectionState("live");
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnectionState("reconnecting");
        }
      });

    // 15-second fallback polling in case Realtime disconnects
    const interval = setInterval(() => {
      void refresh();
    }, 15_000);

    return () => {
      clearInterval(interval);
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Browser blocked or unsupported fullscreen API
    }
  }

  function enterBigScreen() {
    setBigScreen(true);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/tech/ranking?screen=1");
    }
  }

  async function exitBigScreen() {
    if (typeof document !== "undefined" && document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore fullscreen exit failure
      }
    }
    setBigScreen(false);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/tech/ranking");
    }
  }

  const noPointsYet =
    data.standings.length > 0 &&
    data.standings.every((s) => s.total === 0 && s.activeMovements === 0);

  if (bigScreen) {
    const useTwoColumns = data.standings.length > 10;
    const isDense = data.standings.length > 8;

    return (
      <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[var(--color-background)] p-4 sm:p-8">
        <div className="mx-auto flex h-full w-full max-w-7xl flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <BrandLogo variant="mark" height={48} />
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-[var(--text-big-screen)] font-bold leading-none text-[var(--color-text-primary)]">
                    {`${data.eventName} — ${UI_TEXT.tech.ranking.title}`}
                  </h1>
                  <Badge variant={connectionState === "live" ? "open" : "muted"}>
                    {connectionState === "live" ? (
                      <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {connectionState === "live" ? "Live" : "Reconnecting"}
                    </span>
                  </Badge>
                  {refreshing ? <Spinner size="sm" /> : null}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void toggleFullscreen()}
              >
                {isFullscreen ? (
                  <>
                    <Shrink className="h-4 w-4" aria-hidden="true" />
                    <span>Exit fullscreen</span>
                  </>
                ) : (
                  <>
                    <Expand className="h-4 w-4" aria-hidden="true" />
                    <span>Fullscreen</span>
                  </>
                )}
              </Button>

              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => void exitBigScreen()}
              >
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
                <span>{UI_TEXT.tech.ranking.bigScreenExit}</span>
              </Button>
            </div>
          </div>

          {error ? <Alert variant="error">{error}</Alert> : null}

          {data.standings.length === 0 ? (
            <Card className="flex-1">
              <EmptyState
                title="No teams or points yet"
                description="Standings will appear as soon as scores are recorded."
              />
            </Card>
          ) : (
            <div
              className={`grid min-h-0 flex-1 ${
                useTwoColumns
                  ? "grid-cols-1 gap-3 md:grid-cols-2"
                  : "grid-cols-1 gap-2.5"
              }`}
              style={{
                gridAutoRows: useTwoColumns
                  ? "minmax(0, 1fr)"
                  : `minmax(0, 1fr)`,
              }}
            >
              {data.standings.map((row) => {
                const isHighlighted = highlightedTeams.has(row.teamNumber);
                return (
                  <div
                    key={row.teamNumber}
                    className={`flex items-center justify-between gap-4 rounded-[var(--radius-md)] border px-5 transition-colors duration-500 ${
                      isDense ? "py-2" : "py-2.5"
                    } ${
                      isHighlighted
                        ? "border-[var(--color-brand-cyan)] bg-[var(--color-cyan-tint)]"
                        : "border-[var(--color-border-dark)] bg-[var(--color-surface-dark)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-4 sm:gap-6">
                      <span
                        className={`shrink-0 font-bold tabular-nums text-[var(--color-brand-cyan)] ${
                          isDense
                            ? "text-[var(--text-xl)] sm:text-[var(--text-2xl)]"
                            : "text-[var(--text-2xl)] sm:text-[var(--text-big-screen)]"
                        }`}
                      >
                        #{row.rank}
                      </span>
                      <span
                        className={`truncate font-bold text-[var(--color-text-primary)] ${
                          isDense
                            ? "text-[var(--text-lg)] sm:text-[var(--text-xl)]"
                            : "text-[var(--text-xl)] sm:text-[var(--text-2xl)]"
                        }`}
                      >
                        {formatTeamLabel(row.teamNumber, row.name)}
                      </span>
                    </div>

                    <span
                      className={`shrink-0 font-bold tabular-nums text-[var(--color-brand-cyan)] ${
                        isDense
                          ? "text-[var(--text-xl)] sm:text-[var(--text-2xl)]"
                          : "text-[var(--text-2xl)] sm:text-[var(--text-big-screen)]"
                      }`}
                    >
                      {`${row.total} ${data.labels.currency_short}`}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error ? <Alert variant="error">{error}</Alert> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[var(--text-xl)] font-bold text-[var(--color-text-primary)] sm:text-[var(--text-2xl)]">
              {UI_TEXT.tech.ranking.title}
            </h1>
            <Badge variant={connectionState === "live" ? "open" : "muted"}>
              {connectionState === "live" ? (
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{connectionState === "live" ? "Live" : "Reconnecting"}</span>
            </Badge>
            {refreshing ? <Spinner size="sm" /> : null}
          </div>
          <p className="text-[var(--text-sm)] text-[var(--color-text-muted)]">
            {UI_TEXT.tech.ranking.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/tech/ranking?screen=1"
            onClick={(e) => {
              e.preventDefault();
              enterBigScreen();
            }}
            className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
            <span>{UI_TEXT.tech.ranking.bigScreenEnable}</span>
          </Link>
        </div>
      </div>

      {noPointsYet ? (
        <Alert variant="info">
          No points recorded yet. Scores update automatically as activities and
          purchases are recorded.
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Trophy
              className="h-5 w-5 text-[var(--color-brand-cyan)]"
              aria-hidden="true"
            />
            <span>{UI_TEXT.tech.ranking.title}</span>
          </CardTitle>
          <CardDescription>
            {`Theoretical max: ${data.expectedMaxTotal} ${data.labels.currency_short} · Tap a team to open its read-only ledger view.`}
          </CardDescription>
        </CardHeader>

        {data.standings.length === 0 ? (
          <EmptyState
            title="No points recorded yet"
            description="Teams will appear here once configured."
          />
        ) : (
          <Table<StandingRow>
            rows={data.standings}
            getRowKey={(row) => row.teamNumber}
            caption={UI_TEXT.tech.ranking.title}
            columns={[
              {
                key: "rank",
                header: UI_TEXT.tech.ranking.rankHeader,
                cell: (row) => (
                  <span className="font-bold tabular-nums text-[var(--color-brand-cyan)]">
                    #{row.rank}
                  </span>
                ),
              },
              {
                key: "team",
                header: UI_TEXT.tech.ranking.teamHeader,
                cell: (row) => (
                  <Link
                    href={`/tech/teams/${row.teamNumber}`}
                    className="inline-flex min-h-10 items-center gap-1.5 font-bold text-[var(--color-text-primary)] hover:text-[var(--color-brand-cyan)]"
                  >
                    <span>{formatTeamLabel(row.teamNumber, row.name)}</span>
                    <ChevronRight
                      className="h-4 w-4 text-[var(--color-text-muted)]"
                      aria-hidden="true"
                    />
                  </Link>
                ),
              },
              {
                key: "total",
                header: "Total HP",
                align: "right",
                cell: (row) => {
                  const isHighlighted = highlightedTeams.has(row.teamNumber);
                  return (
                    <Badge
                      variant={isHighlighted ? "cyan" : "open"}
                      className="tabular-nums"
                    >
                      {`${row.total} ${data.labels.currency_short}`}
                    </Badge>
                  );
                },
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
