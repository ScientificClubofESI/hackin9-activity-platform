import type { ReactNode } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import {
  Badge,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";
import { formatActivityScale, RULE_TYPE_LABELS } from "@/lib/rules/format";
import type { RuleType } from "@/lib/rules/types";

export interface ActivityHeaderProps {
  name: string;
  ruleType: RuleType;
  params: unknown;
  minPoints: number;
  maxPoints: number;
  currencyShort: string;
  status: "open" | "finished";
  recordedCount: number;
  totalTeams: number;
  progressLabel?: string;
  description?: string;
  action?: ReactNode;
}

export function ActivityHeader({
  name,
  ruleType,
  params,
  minPoints,
  maxPoints,
  currencyShort,
  status,
  recordedCount,
  totalTeams,
  progressLabel,
  description,
  action,
}: ActivityHeaderProps) {
  const scaleText = formatActivityScale(ruleType, params, currencyShort);
  const isFinished = status === "finished";

  return (
    <Card>
      <CardHeader className="mb-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>{name}</CardTitle>
              <Badge variant={isFinished ? "closed" : "open"}>
                {isFinished ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{UI_TEXT.tech.activities.statusFinished}</span>
                  </>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{UI_TEXT.tech.activities.statusOpen}</span>
                  </>
                )}
              </Badge>
              <Badge variant="cyan" className="tabular-nums">
                {progressLabel ?? `${recordedCount}/${totalTeams} teams recorded`}
              </Badge>
              <Badge variant="muted" className="tabular-nums">
                {`${minPoints}–${maxPoints} ${currencyShort}`}
              </Badge>
            </div>
            <CardDescription>
              {description ??
                `${RULE_TYPE_LABELS[ruleType]} · ${UI_TEXT.tech.activities.scaleTitle}: ${scaleText}`}
            </CardDescription>
          </div>

          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      </CardHeader>
    </Card>
  );
}
