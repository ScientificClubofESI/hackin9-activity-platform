import { Badge } from "@/components/ui";

export interface ActivityPointsCellProps {
  points: number;
  computedPoints?: number | null;
  currencyShort: string;
  ceilingCapped?: boolean;
  ceilingReached?: boolean;
  earnedCeiling?: number | null;
  prefixPlus?: boolean;
}

export function formatActivityCeilingNote(
  earnedCeiling: number | null | undefined,
  currencyShort: string,
): string | null {
  if (earnedCeiling === null || earnedCeiling === undefined) {
    return null;
  }
  return `A team cannot earn more than ${earnedCeiling} ${currencyShort} from activities.`;
}

/**
 * Shared activity Points cell showing stored points, and when capped by the
 * team earned-points ceiling, displays `"X HP (capped, computed Y)"` alongside
 * a `"Ceiling N reached"` badge.
 */
export function ActivityPointsCell({
  points,
  computedPoints,
  currencyShort,
  ceilingCapped = false,
  ceilingReached = false,
  earnedCeiling,
  prefixPlus = false,
}: ActivityPointsCellProps) {
  const isCappedByCeiling =
    ceilingCapped &&
    typeof computedPoints === "number" &&
    computedPoints > points;

  if (!isCappedByCeiling) {
    const label =
      prefixPlus && points > 0
        ? `+${points} ${currencyShort}`
        : `${points} ${currencyShort}`;
    return (
      <Badge variant={points > 0 ? "open" : "muted"} className="tabular-nums">
        {label}
      </Badge>
    );
  }

  const ceilingBadgeLabel =
    earnedCeiling !== null && earnedCeiling !== undefined
      ? `Ceiling ${earnedCeiling} reached`
      : "Ceiling reached";

  return (
    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
      <Badge variant={points > 0 ? "warning" : "muted"} className="tabular-nums">
        {`${points} ${currencyShort} (capped, computed ${computedPoints})`}
      </Badge>
      {ceilingReached || earnedCeiling != null ? (
        <Badge variant="warning" className="tabular-nums">
          {ceilingBadgeLabel}
        </Badge>
      ) : null}
    </div>
  );
}
