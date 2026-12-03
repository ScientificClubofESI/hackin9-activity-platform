import "server-only";
import { recordBroadcastTiming } from "@/lib/perf";
import { getSupabaseAdminClient } from "./server";
import {
  REALTIME_CHANNEL,
  type BroadcastEventName,
} from "./realtimeChannel";

export { REALTIME_CHANNEL, type BroadcastEventName };

export const BROADCAST_TIMEOUT_MS = 1200;

const globalForRealtime = globalThis as unknown as {
  __hackpointsActiveBroadcasts?: number;
};

function adjustActiveBroadcasts(delta: number): number {
  const next = Math.max(
    0,
    (globalForRealtime.__hackpointsActiveBroadcasts ?? 0) + delta,
  );
  globalForRealtime.__hackpointsActiveBroadcasts = next;
  return next;
}

/**
 * Broadcasts a Realtime event over Supabase's official HTTP REST endpoint
 * (`channel.httpSend`) using the shared `REALTIME_CHANNEL` constant.
 * Awaited up to a short timeout so delivery finishes reliably before server
 * route handlers return, never rejects or stalls the caller, and logs failures
 * server-side without exposing secrets or payloads.
 */
export async function broadcastRealtimeEvent(
  event: BroadcastEventName,
  payload: Record<string, unknown> = {},
): Promise<void> {
  const startedAt = performance.now();
  const admin = getSupabaseAdminClient();
  const channel = admin.channel(REALTIME_CHANNEL);
  adjustActiveBroadcasts(1);

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const sendPromise = channel.httpSend(event, payload, {
      timeout: BROADCAST_TIMEOUT_MS,
    });
    const timeoutPromise = new Promise<{ success: false; timedOut: true }>(
      (resolve) => {
        timeoutId = setTimeout(
          () => resolve({ success: false, timedOut: true }),
          BROADCAST_TIMEOUT_MS,
        );
      },
    );

    const outcome = await Promise.race([sendPromise, timeoutPromise]);
    if ("timedOut" in outcome) {
      if (outcome.timedOut) {
        console.warn(
          `[realtime] Broadcast timed out after ${BROADCAST_TIMEOUT_MS}ms`,
          {
            channel: REALTIME_CHANNEL,
            event,
          },
        );
      }
    } else if (!outcome.success) {
      console.warn("[realtime] Broadcast did not report success", {
        channel: REALTIME_CHANNEL,
        event,
        error: outcome.error || "unknown_error",
      });
    }
  } catch (err) {
    console.warn("[realtime] Failed to broadcast event", {
      channel: REALTIME_CHANNEL,
      event,
      error: err instanceof Error ? err.message : "unknown_error",
    });
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    const remaining = adjustActiveBroadcasts(-1);
    if (remaining === 0) {
      await Promise.resolve(admin.removeChannel(channel)).catch(() => undefined);
    }
    recordBroadcastTiming(performance.now() - startedAt);
  }
}
