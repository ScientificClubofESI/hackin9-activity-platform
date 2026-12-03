"use client";

import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseBrowserClient } from "./client";
import { REALTIME_CHANNEL, type BroadcastEventName } from "./realtimeChannel";

export type LiveConnectionState = "live" | "reconnecting";

export const REALTIME_POLL_LIVE_MS = 15_000;
export const REALTIME_POLL_RECONNECTING_MS = 3_000;
export const REALTIME_BACKOFF_INITIAL_MS = 1_000;
export const REALTIME_BACKOFF_MAX_MS = 15_000;

const ALL_BROADCAST_EVENTS: readonly BroadcastEventName[] = [
  "ranking_updated",
  "evaluation_received",
  "evaluation_window_updated",
  "activity_state_updated",
];

interface HubSubscriber {
  events: ReadonlySet<BroadcastEventName>;
  onEvent: (event: BroadcastEventName, payload: Record<string, unknown>) => void;
  onReconnect: () => void;
  onStatusChange: (state: LiveConnectionState) => void;
}

class SharedRealtimeHub {
  private subscribers = new Set<HubSubscriber>();
  private client: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private pendingTeardown: Promise<unknown> | null = null;
  private connectionState: LiveConnectionState = "reconnecting";
  private retryAttempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private windowListenersBound = false;
  private channelGen = 0;

  getState(): LiveConnectionState {
    return this.connectionState;
  }

  private setState(next: LiveConnectionState) {
    if (this.connectionState === next) return;
    this.connectionState = next;
    for (const sub of this.subscribers) {
      sub.onStatusChange(next);
    }
  }

  private clearRetryTimer() {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private handleOnline = () => {
    if (this.subscribers.size === 0) return;
    this.retryAttempt = 0;
    this.clearRetryTimer();
    if (this.connectionState !== "live") {
      void this.resubscribe();
    } else {
      for (const sub of this.subscribers) {
        sub.onReconnect();
      }
    }
  };

  private bindWindowListeners() {
    if (
      this.windowListenersBound ||
      typeof window === "undefined" ||
      typeof window.addEventListener !== "function"
    ) {
      return;
    }
    window.addEventListener("online", this.handleOnline);
    this.windowListenersBound = true;
  }

  private unbindWindowListeners() {
    if (
      !this.windowListenersBound ||
      typeof window === "undefined" ||
      typeof window.removeEventListener !== "function"
    ) {
      return;
    }
    window.removeEventListener("online", this.handleOnline);
    this.windowListenersBound = false;
  }

  private scheduleReconnect() {
    if (this.subscribers.size === 0 || this.retryTimer !== null) return;
    const delay = Math.min(
      REALTIME_BACKOFF_INITIAL_MS * 2 ** this.retryAttempt,
      REALTIME_BACKOFF_MAX_MS,
    );
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.subscribers.size > 0) {
        void this.resubscribe();
      }
    }, delay);
  }

  private async tearDownChannel() {
    this.channelGen += 1;
    const client = this.client;
    const ch = this.channel;
    this.channel = null;
    if (!client || !ch) return;
    try {
      const result = client.removeChannel(ch);
      if (
        result &&
        typeof (result as PromiseLike<unknown>).then === "function"
      ) {
        this.pendingTeardown = Promise.resolve(result)
          .catch(() => undefined)
          .finally(() => {
            this.pendingTeardown = null;
          });
        await this.pendingTeardown;
      }
    } catch {
      this.pendingTeardown = null;
    }
  }

  private async resubscribe() {
    await this.tearDownChannel();
    if (this.subscribers.size > 0) {
      this.ensureSubscribed();
    }
  }

  private startSubscriptionSync() {
    if (this.channel || this.subscribers.size === 0) return;

    const gen = ++this.channelGen;
    const client = getSupabaseBrowserClient();
    this.client = client;

    let ch = client.channel(REALTIME_CHANNEL);
    for (const evt of ALL_BROADCAST_EVENTS) {
      ch = ch.on("broadcast", { event: evt }, (msg) => {
        if (gen !== this.channelGen) return;
        const payload =
          msg && typeof msg === "object" && "payload" in msg && msg.payload && typeof msg.payload === "object"
            ? (msg.payload as Record<string, unknown>)
            : {};
        for (const sub of this.subscribers) {
          if (sub.events.has(evt)) {
            sub.onEvent(evt, payload);
          }
        }
      });
    }

    ch.subscribe((status) => {
      if (gen !== this.channelGen || this.subscribers.size === 0) return;
      if (status === "SUBSCRIBED") {
        this.retryAttempt = 0;
        this.clearRetryTimer();
        this.setState("live");
        for (const sub of this.subscribers) {
          sub.onReconnect();
        }
      } else if (
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        this.setState("reconnecting");
        this.scheduleReconnect();
      }
    });

    this.channel = ch;
  }

  private ensureSubscribed() {
    if (this.channel || this.subscribers.size === 0) return;
    if (this.pendingTeardown) {
      void this.pendingTeardown.finally(() => {
        if (this.subscribers.size > 0 && !this.channel) {
          this.startSubscriptionSync();
        }
      });
      return;
    }
    this.startSubscriptionSync();
  }

  subscribe(sub: HubSubscriber): () => void {
    this.subscribers.add(sub);
    this.bindWindowListeners();
    sub.onStatusChange(this.connectionState);
    this.ensureSubscribed();

    return () => {
      this.subscribers.delete(sub);
      if (this.subscribers.size === 0) {
        this.clearRetryTimer();
        this.unbindWindowListeners();
        this.connectionState = "reconnecting";
        this.retryAttempt = 0;
        void this.tearDownChannel();
      }
    };
  }

  /** @internal Test helper only. */
  resetForTests() {
    this.clearRetryTimer();
    this.unbindWindowListeners();
    this.subscribers.clear();
    this.channelGen += 1;
    this.channel = null;
    this.client = null;
    this.pendingTeardown = null;
    this.connectionState = "reconnecting";
    this.retryAttempt = 0;
  }
}

export const sharedRealtimeHub = new SharedRealtimeHub();

export function isDocumentVisible(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState !== "hidden";
}

/**
 * Shared React hook for live screens subscribing to `REALTIME_CHANNEL`.
 * Combines the single shared channel hub (with reconnect backoff and refetch on SUBSCRIBED),
 * adaptive visibility-aware polling (3s reconnecting / 15s live / paused while hidden),
 * and immediate refetch on focus, visibilitychange (visible), and online events.
 */
export function useRealtimeChannel(options: {
  enabled?: boolean;
  events: readonly BroadcastEventName[];
  onEvent: (event: BroadcastEventName, payload: Record<string, unknown>) => void;
  onSync: () => void;
  pollWhenEnabled?: boolean;
}): LiveConnectionState {
  const {
    enabled = true,
    events,
    onEvent,
    onSync,
    pollWhenEnabled = true,
  } = options;

  const [connectionState, setConnectionState] = useState<LiveConnectionState>(
    () => sharedRealtimeHub.getState(),
  );
  const eventsKey = events.join(",");

  const callbacksRef = useRef({ onEvent, onSync });
  useEffect(() => {
    callbacksRef.current = { onEvent, onSync };
  }, [onEvent, onSync]);

  useEffect(() => {
    if (!enabled) return;

    const eventSet = new Set<BroadcastEventName>(
      eventsKey ? (eventsKey.split(",") as BroadcastEventName[]) : [],
    );

    const unsubscribe = sharedRealtimeHub.subscribe({
      events: eventSet,
      onEvent: (evt, payload) => {
        callbacksRef.current.onEvent(evt, payload);
      },
      onReconnect: () => {
        callbacksRef.current.onSync();
      },
      onStatusChange: (next) => {
        setConnectionState(next);
      },
    });

    const handleVisibleSync = () => {
      if (isDocumentVisible()) {
        callbacksRef.current.onSync();
      }
    };

    const hasWindowListeners =
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function";
    const hasDocumentListeners =
      typeof document !== "undefined" &&
      typeof document.addEventListener === "function";

    if (hasWindowListeners) {
      window.addEventListener("focus", handleVisibleSync);
    }
    if (hasDocumentListeners) {
      document.addEventListener("visibilitychange", handleVisibleSync);
    }

    return () => {
      unsubscribe();
      if (hasWindowListeners) {
        window.removeEventListener("focus", handleVisibleSync);
      }
      if (hasDocumentListeners) {
        document.removeEventListener("visibilitychange", handleVisibleSync);
      }
    };
  }, [enabled, eventsKey]);

  useEffect(() => {
    if (!enabled || !pollWhenEnabled) return;

    let intervalId: ReturnType<typeof setInterval> | null = null;
    const pollMs =
      connectionState === "live"
        ? REALTIME_POLL_LIVE_MS
        : REALTIME_POLL_RECONNECTING_MS;

    const syncInterval = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
      if (isDocumentVisible()) {
        intervalId = setInterval(() => {
          callbacksRef.current.onSync();
        }, pollMs);
      }
    };

    syncInterval();

    const hasDocumentListeners =
      typeof document !== "undefined" &&
      typeof document.addEventListener === "function";
    if (hasDocumentListeners) {
      document.addEventListener("visibilitychange", syncInterval);
    }

    return () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
      }
      if (hasDocumentListeners) {
        document.removeEventListener("visibilitychange", syncInterval);
      }
    };
  }, [connectionState, enabled, pollWhenEnabled]);

  return connectionState;
}
