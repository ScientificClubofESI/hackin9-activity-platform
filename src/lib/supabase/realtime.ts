import "server-only";
import { getSupabaseAdminClient } from "./server";
import {
  REALTIME_CHANNEL,
  type BroadcastEventName,
} from "./realtimeChannel";

export { REALTIME_CHANNEL, type BroadcastEventName };

/**
 * Broadcasts lightweight, non-sensitive notifications to connected clients.
 * Clients must refetch authorized data through server route handlers.
 */
export async function broadcastRealtimeEvent(
  event: BroadcastEventName,
  payload: Record<string, unknown> = {},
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
