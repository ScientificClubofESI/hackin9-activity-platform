import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Clock } from "lucide-react";
import {
  ActivityHeader,
  CheckinView,
  CounterTable,
  PodiumRanking,
  TeamActivityTable,
} from "@/components/activity";
import { FindTheWordView } from "@/components/tech/FindTheWordView";
import { Alert, Badge, Card, EmptyState } from "@/components/ui";
import { getCheckinStandings } from "@/lib/activities/checkinService";
import { getCounterSnapshot } from "@/lib/activities/counterService";
import { getConfig } from "@/lib/config/loader";
import { rankingParamsSchema } from "@/lib/config/schema";
import { formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";
import { normalizeLettersWordsParams, type RuleType } from "@/lib/rules";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

function renderErrorCard(message: string) {
  return (
    <Card>
      <div className="space-y-4">
        <Alert variant="error">{message}</Alert>
        <div>
          <Link
            href="/tech/activities"
            className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{UI_TEXT.common.back}</span>
          </Link>
        </div>
      </div>
    </Card>
  );
}

export async function ActivityDetailServer({ id }: { id: string }) {
  const config = getConfig();
  const admin = getSupabaseAdminClient();
  const currencyShort = config.settings.labels.currency_short;

  const [activityRes, teamsRes, movementsRes, statesRes, totalsRes] =
    await Promise.all([
      admin
        .from("activities")
        .select(
          "id, name, sort_order, rule_type, params, min_points, max_points, status",
        )
        .eq("id", id)
        .maybeSingle(),
      admin
        .from("teams")
        .select("number, name")
        .order("number", { ascending: true }),
      admin
        .from("point_movements")
        .select("id, team_number, points, result, entered_by, created_at")
        .eq("activity_id", id)
        .eq("kind", "activity")
        .eq("status", "active")
        .order("team_number", { ascending: true }),
      admin
        .from("activity_team_state")
        .select("team_number, status, place, data")
        .eq("activity_id", id),
      admin.from("team_totals").select("team_number, total"),
    ]);

  if (activityRes.error) {
    return renderErrorCard(UI_TEXT.common.unexpectedError);
  }

  if (!activityRes.data) {
    notFound();
  }

  const act = activityRes.data;
  const teams = teamsRes.data ?? [];

  if (act.rule_type === "letters_words_counter") {
    const initialMovements = (movementsRes.data ?? []).map((m) => ({
      id: Number(m.id),
      team_number: Number(m.team_number),
      points: Number(m.points),
      result:
        m.result && typeof m.result === "object"
          ? (m.result as Record<string, unknown>)
          : {},
      entered_by: String(m.entered_by ?? ""),
      created_at: String(m.created_at ?? ""),
    }));

    const initialError =
      teamsRes.error || movementsRes.error
        ? "Unable to load all activity data. Click Retry to refresh."
        : null;

    return (
      <FindTheWordView
        currencyShort={currencyShort}
        activity={{
          id: act.id,
          name: act.name,
          min_points: act.min_points,
          max_points: act.max_points,
          status: "open",
          params: normalizeLettersWordsParams(act.params),
        }}
        teams={teams}
        initialMovements={initialMovements}
        initialError={initialError}
        earnedCeiling={config.scoring.team_earned_ceiling ?? null}
      />
    );
  }

  if (act.rule_type === "member_validation") {
    const initialSnapshot = await getCheckinStandings(act.id);
    return (
      <CheckinView
        initialSnapshot={initialSnapshot}
        currencyShort={currencyShort}
      />
    );
  }

  if (act.rule_type === "capped_counter") {
    const initialSnapshot = await getCounterSnapshot(act.id);
    return (
      <CounterTable
        initialSnapshot={initialSnapshot}
        currencyShort={currencyShort}
      />
    );
  }

  if (act.rule_type === "ranking") {
    const parsedParams = rankingParamsSchema.safeParse(act.params);
    if (parsedParams.success) {
      const isPitchMode = parsedParams.data.participation_default === "absent";
      const initialStates = (statesRes.data ?? []).map((st) => {
        const rawStatus = (st.status as string | null) ?? null;
        const normalizedStatus =
          isPitchMode && rawStatus === "absent" ? "upcoming" : rawStatus;
        const normalizedPlace =
          isPitchMode && normalizedStatus !== "pitched"
            ? null
            : ((st.place as number | null) ?? null);
        return {
          team_number: st.team_number as number,
          status: normalizedStatus,
          place: normalizedPlace,
          data:
            st.data && typeof st.data === "object"
              ? (st.data as Record<string, unknown>)
              : {},
        };
      });
      const initialMovements = (movementsRes.data ?? []).map((m) => ({
        team_number: m.team_number as number,
        points: m.points as number,
        result:
          m.result && typeof m.result === "object"
            ? (m.result as Record<string, unknown>)
            : undefined,
        entered_by: m.entered_by as string | undefined,
      }));
      const initialTotals = (totalsRes.data ?? []).map((t) => ({
        team_number: Number(t.team_number),
        total: Number(t.total ?? 0),
      }));

      return (
        <PodiumRanking
          activity={{
            id: act.id,
            name: act.name,
            rule_type: act.rule_type as RuleType,
            params: parsedParams.data,
            min_points: act.min_points,
            max_points: act.max_points,
            status: "open",
          }}
          teams={teams}
          initialStates={initialStates}
          initialMovements={initialMovements}
          initialTotals={initialTotals}
          earnedCeiling={config.scoring.team_earned_ceiling ?? null}
          currencyShort={currencyShort}
        />
      );
    }
  }

  const movementByTeam = new Map(
    (movementsRes.data ?? []).map((m) => [m.team_number as number, m]),
  );
  const stateByTeam = new Map(
    (statesRes.data ?? []).map((s) => [s.team_number as number, s]),
  );

  const recordedSet = new Set<number>(movementByTeam.keys());
  for (const [teamNum, st] of stateByTeam.entries()) {
    if (st.status === "scored" || st.status === "absent") {
      recordedSet.add(teamNum);
    }
  }

  const rows = teams.map((t) => {
    const m = movementByTeam.get(t.number);
    const st = stateByTeam.get(t.number);
    return {
      teamNumber: t.number,
      teamName: t.name,
      status: m ? "scored" : st?.status === "absent" ? "absent" : "pending",
      points: m ? (m.points as number) : st?.status === "absent" ? 0 : null,
    };
  });

  return (
    <div className="space-y-5">
      <ActivityHeader
        name={act.name}
        ruleType={act.rule_type as RuleType}
        params={act.params}
        minPoints={act.min_points}
        maxPoints={act.max_points}
        currencyShort={currencyShort}
        recordedCount={recordedSet.size}
        totalTeams={teams.length}
        action={
          <Link
            href="/tech/activities"
            className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{UI_TEXT.common.back}</span>
          </Link>
        }
      />

      <Card>
        <EmptyState
          icon={<Clock className="h-7 w-7" aria-hidden="true" />}
          title={UI_TEXT.tech.activities.comingSoonBadge}
          description={UI_TEXT.tech.activities.comingSoonNote}
        />
      </Card>

      <Card>
        <TeamActivityTable
          rows={rows}
          columns={[
            {
              key: "team",
              header: "Team",
              cell: (r) => (
                <span className="font-medium text-[var(--color-text-primary)]">
                  {formatTeamLabel(r.teamNumber, r.teamName)}
                </span>
              ),
            },
            {
              key: "status",
              header: "Status",
              cell: (r) => (
                <Badge
                  variant={
                    r.status === "scored"
                      ? "open"
                      : r.status === "absent"
                        ? "closed"
                        : "muted"
                  }
                >
                  {r.status}
                </Badge>
              ),
            },
            {
              key: "points",
              header: currencyShort,
              align: "right",
              cell: (r) => (
                <span className="font-semibold tabular-nums text-[var(--color-brand-cyan)]">
                  {r.points !== null ? `${r.points} ${currencyShort}` : "—"}
                </span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}

