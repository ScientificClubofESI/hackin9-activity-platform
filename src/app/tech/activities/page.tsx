import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import {
  Badge,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { RULE_TYPE_LABELS } from "@/lib/rules/format";

export const metadata: Metadata = {
  title: "Activities",
};
import type { RuleType } from "@/lib/rules/types";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const IMPLEMENTED_ACTIVITY_IDS = new Set([
  "on_time_checkin",
  "find_the_word",
  "shark_tank_pitch",
  "random_object_game",
  "secret_card_deduction",
]);

export default async function TechActivitiesPage() {
  const config = getConfig();
  const admin = getSupabaseAdminClient();
  const currencyShort = config.settings.labels.currency_short;

  const [activitiesRes, teamsRes, movementsRes, statesRes] = await Promise.all([
    admin
      .from("activities")
      .select(
        "id, name, sort_order, rule_type, min_points, max_points, status",
      )
      .order("sort_order", { ascending: true }),
    admin.from("teams").select("number", { count: "exact", head: true }),
    admin
      .from("point_movements")
      .select("activity_id, team_number")
      .eq("kind", "activity")
      .eq("status", "active"),
    admin
      .from("activity_team_state")
      .select("activity_id, team_number")
      .in("status", ["scored", "absent"]),
  ]);

  const recordedByActivity = new Map<string, Set<number>>();
  for (const row of movementsRes.data ?? []) {
    if (!row.activity_id) continue;
    let set = recordedByActivity.get(row.activity_id);
    if (!set) {
      set = new Set<number>();
      recordedByActivity.set(row.activity_id, set);
    }
    set.add(row.team_number as number);
  }
  for (const row of statesRes.data ?? []) {
    let set = recordedByActivity.get(row.activity_id);
    if (!set) {
      set = new Set<number>();
      recordedByActivity.set(row.activity_id, set);
    }
    set.add(row.team_number as number);
  }

  const totalTeams = teamsRes.count ?? 0;

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>{UI_TEXT.tech.activities.hubTitle}</CardTitle>
          <CardDescription>{UI_TEXT.tech.activities.hubSubtitle}</CardDescription>
        </CardHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          {(activitiesRes.data ?? []).map((act) => {
            const screenReady = IMPLEMENTED_ACTIVITY_IDS.has(act.id);
            const recordedCount = recordedByActivity.get(act.id)?.size ?? 0;
            const ruleLabel =
              RULE_TYPE_LABELS[act.rule_type as RuleType] ?? act.rule_type;
            const isFinished =
              act.rule_type !== "letters_words_counter" &&
              act.status === "finished";
            const progressText =
              act.rule_type === "letters_words_counter"
                ? `${recordedCount}/${totalTeams} teams recorded`
                : `${recordedCount}/${totalTeams} teams`;

            return (
              <div
                key={act.id}
                className="flex flex-col justify-between gap-4 rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[var(--text-base)] font-bold text-[var(--color-text-primary)]">
                      {`${act.sort_order}. ${act.name}`}
                    </h3>
                    <Badge variant={isFinished ? "closed" : "open"}>
                      {isFinished
                        ? UI_TEXT.tech.activities.statusFinished
                        : UI_TEXT.tech.activities.statusOpen}
                    </Badge>
                  </div>

                  <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    {ruleLabel}
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="cyan" className="tabular-nums">
                      {progressText}
                    </Badge>
                    <Badge variant="neutral" className="tabular-nums">
                      {`Max ${act.max_points} ${currencyShort}`}
                    </Badge>
                  </div>
                </div>

                {screenReady ? (
                  <Link
                    href={`/tech/activities/${act.id}`}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-4 py-2 text-[var(--text-sm)] font-bold text-[var(--color-text-dark)] hover:brightness-95"
                  >
                    <span>{UI_TEXT.tech.activities.openActivity}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <div className="inline-flex min-h-11 items-center justify-between gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-dark)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-bold text-[var(--color-text-muted)] opacity-75">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{UI_TEXT.tech.activities.comingSoonBadge}</span>
                    </span>
                    <span>{UI_TEXT.tech.activities.comingSoonNote}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
