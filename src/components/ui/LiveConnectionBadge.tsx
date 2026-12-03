import { Radio, WifiOff } from "lucide-react";
import type { LiveConnectionState } from "@/lib/supabase/realtimeClient";
import { Badge } from "./Badge";

export interface LiveConnectionBadgeProps {
  state: LiveConnectionState;
  /** On narrow screens (<sm), shrink to a status dot while keeping screen-reader label. */
  compactOnMobile?: boolean;
  className?: string;
}

/**
 * Compact status indicator showing whether the browser's Realtime Broadcast link
 * is subscribed ("Live") or using fast polling fallback while reconnecting ("Reconnecting").
 */
export function LiveConnectionBadge({
  state,
  compactOnMobile = false,
  className = "",
}: LiveConnectionBadgeProps) {
  const isLive = state === "live";
  const label = isLive ? "Live" : "Reconnecting";

  if (compactOnMobile) {
    return (
      <Badge
        variant={isLive ? "open" : "muted"}
        className={`min-h-11 min-w-11 justify-center px-[var(--space-3)] sm:min-w-0 ${className}`}
      >
        <span
          aria-hidden="true"
          className={`h-2.5 w-2.5 shrink-0 rounded-full sm:hidden ${
            isLive
              ? "bg-[var(--color-success)]"
              : "bg-[var(--color-text-muted)]"
          }`}
        />
        {isLive ? (
          <Radio
            className="hidden h-3.5 w-3.5 shrink-0 sm:inline-block"
            aria-hidden="true"
          />
        ) : (
          <WifiOff
            className="hidden h-3.5 w-3.5 shrink-0 sm:inline-block"
            aria-hidden="true"
          />
        )}
        <span className="sr-only sm:not-sr-only">{label}</span>
      </Badge>
    );
  }

  return (
    <Badge variant={isLive ? "open" : "muted"} className={className}>
      {isLive ? (
        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{label}</span>
    </Badge>
  );
}
