"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, EyeOff, Radio } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Spinner,
} from "@/components/ui";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

interface EvaluationItem {
  id: string;
  team_number: number;
  score: number;
  justification: string;
  hidden: boolean;
  created_at: string;
}

interface TeamOption {
  number: number;
  name: string;
}

export default function TechEvaluationsPage() {
  const [evaluations, setEvaluations] = useState<EvaluationItem[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshEvaluations = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/tech/evaluations?includeHidden=${includeHidden ? "true" : "false"}`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        setError(UI_TEXT.common.unexpectedError);
        return;
      }
      const payload = (await res.json()) as {
        evaluations: EvaluationItem[];
        teams: TeamOption[];
      };
      setEvaluations(payload.evaluations);
      setTeams(payload.teams);
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setLoading(false);
    }
  }, [includeHidden]);

  useEffect(() => {
    let active = true;

    async function fetchInitial() {
      try {
        const res = await fetch(
          `/api/tech/evaluations?includeHidden=${includeHidden ? "true" : "false"}`,
          { cache: "no-store" },
        );
        if (!active) return;
        if (!res.ok) {
          setError(UI_TEXT.common.unexpectedError);
          return;
        }
        const payload = (await res.json()) as {
          evaluations: EvaluationItem[];
          teams: TeamOption[];
        };
        if (active) {
          setEvaluations(payload.evaluations);
          setTeams(payload.teams);
          setError(null);
        }
      } catch {
        if (active) setError(UI_TEXT.common.unexpectedError);
      } finally {
        if (active) setLoading(false);
      }
    }

    void fetchInitial();

    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "evaluation_received" }, () => {
        void refreshEvaluations();
      })
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [includeHidden, refreshEvaluations]);

  async function toggleHidden(item: EvaluationItem) {
    const res = await fetch("/api/tech/evaluations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, hidden: !item.hidden }),
    });
    if (res.ok) {
      await refreshEvaluations();
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CardTitle>{UI_TEXT.tech.stubs.evaluationsTitle}</CardTitle>
              <Badge variant="open">
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{UI_TEXT.tech.ranking.liveBadge}</span>
              </Badge>
            </div>
            <Badge variant="muted">Window Control: TODO</Badge>
          </div>
          <CardDescription>{UI_TEXT.tech.stubs.evaluationsDesc}</CardDescription>
        </CardHeader>

        <Alert variant="info">
          TODO: Add presentation window controls (start team presentation, open/close evaluation window, finish presentation) updating `presentations` and broadcasting `evaluation_window_updated`.
        </Alert>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Incoming Evaluations ({evaluations.length})</CardTitle>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setIncludeHidden((prev) => !prev)}
            >
              {includeHidden ? "Hide hidden entries" : "Show hidden entries"}
            </Button>
          </div>
        </CardHeader>

        {error ? <Alert variant="error">{error}</Alert> : null}

        {loading ? (
          <div className="flex items-center gap-2 py-6 text-[var(--text-sm)] text-[var(--color-text-muted)]">
            <Spinner size="sm" />
            <span>{UI_TEXT.common.loading}</span>
          </div>
        ) : evaluations.length === 0 ? (
          <EmptyState title={UI_TEXT.common.noData} />
        ) : (
          <ul className="divide-y divide-[var(--color-border-dark)]">
            {evaluations.map((item) => {
              const team = teams.find((t) => t.number === item.team_number);
              return (
                <li key={item.id} className="space-y-2 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[var(--text-sm)] font-bold text-[var(--color-text-primary)]">
                        {team
                          ? formatTeamLabel(team.number, team.name)
                          : `Team ${item.team_number}`}
                      </span>
                      <Badge variant="cyan" className="tabular-nums">
                        {`Score: ${item.score}/5`}
                      </Badge>
                      {item.hidden ? <Badge variant="muted">Hidden</Badge> : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void toggleHidden(item)}
                    >
                      {item.hidden ? (
                        <>
                          <Eye className="h-4 w-4" aria-hidden="true" />
                          <span>Unhide</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                          <span>Hide</span>
                        </>
                      )}
                    </Button>
                  </div>
                  <p
                    dir="auto"
                    className="rounded-[var(--radius-sm)] bg-[var(--color-background)] p-3 text-[var(--text-sm)] text-[var(--color-text-primary)]"
                  >
                    {item.justification}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
