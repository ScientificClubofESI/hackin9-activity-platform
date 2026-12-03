import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  Badge,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { getConfig } from "@/lib/config/loader";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function TechActivitiesPage() {
  const config = getConfig();
  const admin = getSupabaseAdminClient();

  const { data: activities } = await admin
    .from("activities")
    .select("id, name, sort_order, rule_type, min_points, max_points, status")
    .order("sort_order", { ascending: true });

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>{UI_TEXT.tech.activities.hubTitle}</CardTitle>
          <CardDescription>{UI_TEXT.tech.activities.hubSubtitle}</CardDescription>
        </CardHeader>

        <div className="grid gap-3 sm:grid-cols-2">
          {(activities ?? []).map((act) => {
            const isReference = act.id === "find_the_word";
            return (
              <div
                key={act.id}
                className="flex flex-col justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--color-border-dark)] bg-[var(--color-background)] p-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-bold text-[var(--color-text-primary)]">
                      {`${act.sort_order}. ${act.name}`}
                    </h3>
                    <Badge variant={isReference ? "open" : "muted"}>
                      {isReference
                        ? UI_TEXT.tech.activities.referenceBadge
                        : UI_TEXT.tech.activities.stubBadge}
                    </Badge>
                  </div>
                  <p className="text-[var(--text-xs)] text-[var(--color-text-muted)]">
                    {`Rule: ${act.rule_type} · Scale: ${act.min_points}–${act.max_points} ${config.settings.labels.currency_short} · Status: ${act.status}`}
                  </p>
                </div>

                {isReference ? (
                  <Link
                    href="/tech/activities/find_the_word"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-brand-cyan)] px-4 py-2 text-[var(--text-sm)] font-bold text-[var(--color-text-dark)] hover:brightness-95"
                  >
                    <span>{UI_TEXT.tech.activities.openActivity}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                ) : (
                  <span className="text-[var(--text-xs)] text-[var(--color-disabled)]">
                    TODO: implement scoring UI & handler for `{act.rule_type}`
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
