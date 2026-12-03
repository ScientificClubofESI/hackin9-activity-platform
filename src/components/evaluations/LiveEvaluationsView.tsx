"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Eye, EyeOff, MessageSquare, Radio } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Select,
} from "@/components/ui";
import {
  buildEvaluationsCsv,
  buildEvaluationsJson,
  type ExportableEvaluationRow,
} from "@/lib/evaluations/exportFormatters";
import type { TechEvaluationsByTeam } from "@/lib/evaluations/service";
import { apiFetch } from "@/lib/api/client";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";
import { EvaluationsNav } from "./EvaluationsNav";

export interface LiveEvaluationsViewProps {
  eventName: string;
  initialScale: { min: number; max: number };
  initialTeams: TechEvaluationsByTeam[];
  initialExportRows: ExportableEvaluationRow[];
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function LiveEvaluationsView({
  eventName,
  initialScale,
  initialTeams,
  initialExportRows,
}: LiveEvaluationsViewProps) {
  const [scale, setScale] = useState(initialScale);
  const [teams, setTeams] = useState<TechEvaluationsByTeam[]>(initialTeams);
  const [exportRows, setExportRows] =
    useState<ExportableEvaluationRow[]>(initialExportRows);
  const [teamFilter, setTeamFilter] = useState<string>("all");
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await apiFetch("/api/tech/evaluations", { cache: "no-store" });
      if (!res.ok) return;
      const payload = (await res.json()) as {
        scale: { min: number; max: number };
        teams: TechEvaluationsByTeam[];
        exportRows: ExportableEvaluationRow[];
      };
      setScale(payload.scale);
      setTeams(payload.teams);
      setExportRows(payload.exportRows);
      setError(null);
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "evaluation_received" }, () => {
        void refresh();
      })
      .on("broadcast", { event: "evaluation_window_updated" }, () => {
        void refresh();
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  async function toggleHidden(id: string, nextHidden: boolean) {
    setError(null);
    setTogglingId(id);
    try {
      const res = await apiFetch("/api/tech/evaluations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, hidden: nextHidden }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        setError(payload.error ?? UI_TEXT.common.unexpectedError);
        return;
      }
      await refresh();
    } catch {
      setError(UI_TEXT.common.unexpectedError);
    } finally {
      setTogglingId(null);
    }
  }

  const totalCountAllTeams = teams.reduce(
    (sum, t) => sum + t.stats.totalCount,
    0,
  );
  const visibleTeams =
    teamFilter === "all"
      ? teams
      : teams.filter((t) => String(t.teamNumber) === teamFilter);

  const safeSlug = eventName.toLowerCase().replace(/[^a-z0-9]+/g, "-");

  return (
    <div className="space-y-5">
      <EvaluationsNav />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>Received Evaluations (Live)</CardTitle>
              <Badge variant="open">
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Live</span>
              </Badge>
              <Badge variant="cyan" className="tabular-nums">
                {`${totalCountAllTeams} total`}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadTextFile(
                    `${safeSlug}-evaluations.csv`,
                    buildEvaluationsCsv(exportRows),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export CSV</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  downloadTextFile(
                    `${safeSlug}-evaluations.json`,
                    buildEvaluationsJson(exportRows),
                    "application/json;charset=utf-8",
                  )
                }
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export JSON</span>
              </Button>
            </div>
          </div>
          <CardDescription>
            Order inside each team is randomly shuffled server-side with no
            timestamps. Hiding masks only justification text; scores always count
            toward team statistics.
          </CardDescription>
        </CardHeader>

        <div className="max-w-xs">
          <Select
            label="Filter team"
            value={teamFilter}
            onChange={(e) => setTeamFilter(e.target.value)}
            options={[
              { value: "all", label: "All teams" },
              ...teams.map((t) => ({
                value: String(t.teamNumber),
                label: `${formatTeamLabel(t.teamNumber, t.teamName)} (${t.stats.totalCount})`,
              })),
            ]}
          />
        </div>
      </Card>

      {error ? <Alert variant="error">{error}</Alert> : null}

      {visibleTeams.map((team) => (
        <Card key={team.teamNumber}>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>
                  {formatTeamLabel(team.teamNumber, team.teamName)}
                </CardTitle>
                <Badge
                  variant={
                    team.status === "current"
                      ? "cyan"
                      : team.status === "finished"
                        ? "open"
                        : "muted"
                  }
                >
                  {team.status === "current"
                    ? "Current"
                    : team.status === "finished"
                      ? "Finished"
                      : "Upcoming"}
                </Badge>
                <Badge variant="muted" className="tabular-nums">
                  {team.slotLabel}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="cyan" className="tabular-nums">
                  {`${team.stats.totalCount} evaluation(s)`}
                </Badge>
                <Badge variant="open" className="tabular-nums">
                  {team.stats.averageScore !== null
                    ? `Avg: ${team.stats.averageScore}/${scale.max}`
                    : "Avg: —"}
                </Badge>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
              {team.stats.distribution.map((bucket) => (
                <Badge
                  key={bucket.score}
                  variant="muted"
                  className="tabular-nums"
                >
                  {`${bucket.score}★: ${bucket.count}`}
                </Badge>
              ))}
            </div>
          </CardHeader>

          {team.items.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-6 w-6" aria-hidden="true" />}
              title="No evaluations received yet"
            />
          ) : (
            <ul className="divide-y divide-[var(--color-border-dark)]">
              {team.items.map((item) => (
                <li
                  key={item.id}
                  className={`space-y-2 py-3 ${item.hidden ? "opacity-60" : ""}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="cyan" className="tabular-nums">
                        {`Score: ${item.score}/${scale.max}`}
                      </Badge>
                      {item.hidden ? <Badge variant="muted">Hidden</Badge> : null}
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      loading={togglingId === item.id}
                      onClick={() => void toggleHidden(item.id, !item.hidden)}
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
                    className={`rounded-[var(--radius-sm)] bg-[var(--color-background)] p-3 text-[var(--text-sm)] ${
                      item.hidden
                        ? "italic text-[var(--color-text-muted)]"
                        : "text-[var(--color-text-primary)]"
                    }`}
                  >
                    {item.justification}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
