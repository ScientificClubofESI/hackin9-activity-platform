import "server-only";
import { recordBroadcastTiming } from "@/lib/perf";
import { getSupabaseAdminClient } from "./server";
import {
  REALTIME_CHANNEL,
  type BroadcastEventName,
} from "./realtimeChannel";

export { REALTIME_CHANNEL, type BroadcastEventName };

const BROADCAST_DEBOUNCE_MS = 60;

interface PendingBroadcast {
  timer: ReturnType<typeof setTimeout>;
  event: BroadcastEventName;
  payload: Record<string, unknown>;
}

const globalForRealtime = globalThis as unknown as {
  __hackpointsPendingBroadcasts?: Map<string, PendingBroadcast>;
};

function getPendingMap(): Map<string, PendingBroadcast> {
  if (!globalForRealtime.__hackpointsPendingBroadcasts) {
    globalForRealtime.__hackpointsPendingBroadcasts = new Map();
  }
  return globalForRealtime.__hackpointsPendingBroadcasts;
}

function buildBroadcastKey(
  event: BroadcastEventName,
  payload: Record<string, unknown>,
): string {
  const scope =
    typeof payload.activityId === "string"
      ? payload.activityId
      : typeof payload.teamNumber === "number"
        ? String(payload.teamNumber)
        : "";
  return `${event}:${scope}`;
}

async function sendRealtimeEventNow(
  event: BroadcastEventName,
  payload: Record<string, unknown>,
): Promise<void> {
  const admin = getSupabaseAdminClient();
  const channel = admin.channel(REALTIME_CHANNEL);
  try {
    await channel.httpSend(event, payload);
  } catch (err) {
    console.warn(`[realtime] Failed to broadcast ${event}:`, err);
  } finally {
    await admin.removeChannel(channel);
  }
}

/**
 * Schedules a non-blocking, burst-debounced Realtime Broadcast notification.
 * Returns immediately without blocking the HTTP response (`broadcastMs = 0`).
 */
export function broadcastRealtimeEvent(
  event: BroadcastEventName,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const key = buildBroadcastKey(event, payload);
  const pending = getPendingMap();
  const existing = pending.get(key);
  if (existing) {
    clearTimeout(existing.timer);
  }

  const timer = setTimeout(() => {
    pending.delete(key);
    void sendRealtimeEventNow(event, payload);
  }, BROADCAST_DEBOUNCE_MS);

  pending.set(key, { timer, event, payload });
  recordBroadcastTiming(0);
  return Promise.resolve();
}
