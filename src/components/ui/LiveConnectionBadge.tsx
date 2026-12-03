import { Radio, WifiOff } from "lucide-react";
import type { LiveConnectionState } from "@/lib/supabase/realtimeClient";
import { Badge } from "./Badge";

export interface LiveConnectionBadgeProps {
  state: LiveConnectionState;
  className?: string;
}

/**
 * Compact status indicator showing whether the browser's Realtime Broadcast link
 * is subscribed ("Live") or using fast polling fallback while reconnecting ("Reconnecting").
 */
export function LiveConnectionBadge({
  state,
  className = "",
}: LiveConnectionBadgeProps) {
  const isLive = state === "live";

  return (
    <Badge variant={isLive ? "open" : "muted"} className={className}>
      {isLive ? (
        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{isLive ? "Live" : "Reconnecting"}</span>
    </Badge>
  );
}
