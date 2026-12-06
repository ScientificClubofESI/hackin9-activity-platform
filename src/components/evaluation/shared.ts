"use client";

import { useEffect, useRef, useState } from "react";
import {
  isDocumentVisible,
  REALTIME_POLL_LIVE_MS,
  REALTIME_POLL_RECONNECTING_MS,
  sharedRealtimeHub,
  type LiveConnectionState,
} from "@/lib/supabase/realtimeClient";

export type CurrentEvaluationResponse =
  | { state: "closed" }
  | { state: "open"; team: { number: number; name: string } };

export const EVAL_SENT_STORAGE_PREFIX = "hackpoints_eval_sent_";
const LEGACY_EVAL_SENT_STORAGE_PREFIX = "hackin_eval_sent_";

export function getSentStorageKey(teamNumber: number): string {
  return `${EVAL_SENT_STORAGE_PREFIX}${teamNumber}`;
}

export function readEvalSentFlag(teamNumber: number, enabled: boolean): boolean {
  if (!enabled || typeof window === "undefined") return false;
  try {
    return (
      window.localStorage.getItem(getSentStorageKey(teamNumber)) === "1" ||
      window.localStorage.getItem(
        `${LEGACY_EVAL_SENT_STORAGE_PREFIX}${teamNumber}`,
      ) === "1"
    );
  } catch {
    return false;
  }
}

export function writeEvalSentFlag(teamNumber: number, enabled: boolean): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getSentStorageKey(teamNumber), "1");
  } catch {
    // Ignore storage restrictions
  }
}

interface WindowConsumer {
  onState: (next: CurrentEvaluationResponse) => void;
  onStatus: (next: LiveConnectionState) => void;
  onEvent?: () => void;
}

const EVAL_EVENTS = new Set([
  "evaluation_window_updated",
  "ranking_updated",
] as const);

class SharedEvaluationWindowStore {
  private consumers = new Set<WindowConsumer>();
  private current: CurrentEvaluationResponse = { state: "closed" };
  private connectionState: LiveConnectionState = sharedRealtimeHub.getState();
  private unsubscribeHub: (() => void) | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<void> | null = null;
  private listenersBound = false;

  getSnapshot(): {
    current: CurrentEvaluationResponse;
    connectionState: LiveConnectionState;
  } {
    return {
      current: this.current,
      connectionState: this.connectionState,
    };
  }

  private clearPoll() {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private syncPoll = () => {
    this.clearPoll();
    if (this.consumers.size === 0 || !isDocumentVisible()) return;
    const pollMs =
      this.connectionState === "live"
        ? REALTIME_POLL_LIVE_MS
        : REALTIME_POLL_RECONNECTING_MS;
    this.pollTimer = setInterval(() => {
      void this.fetchCurrent();
    }, pollMs);
  };

  private handleVisibleOrFocus = () => {
    if (this.consumers.size === 0) return;
    if (isDocumentVisible()) {
      void this.fetchCurrent();
    }
    this.syncPoll();
  };

  private bindListeners() {
    if (this.listenersBound) return;
    if (
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function"
    ) {
      window.addEventListener("focus", this.handleVisibleOrFocus);
    }
    if (
      typeof document !== "undefined" &&
      typeof document.addEventListener === "function"
    ) {
      document.addEventListener("visibilitychange", this.handleVisibleOrFocus);
    }
    this.listenersBound = true;
  }

  private unbindListeners() {
    if (!this.listenersBound) return;
    if (
      typeof window !== "undefined" &&
      typeof window.removeEventListener === "function"
    ) {
      window.removeEventListener("focus", this.handleVisibleOrFocus);
    }
    if (
      typeof document !== "undefined" &&
      typeof document.removeEventListener === "function"
    ) {
      document.removeEventListener(
        "visibilitychange",
        this.handleVisibleOrFocus,
      );
    }
    this.listenersBound = false;
  }

  async fetchCurrent(): Promise<void> {
    if (this.consumers.size === 0) return;
    if (this.inFlight) return this.inFlight;

    this.inFlight = (async () => {
      try {
        const res = await fetch("/api/evaluations/current", {
          cache: "no-store",
        });
        if (!res.ok || this.consumers.size === 0) return;
        const data = (await res.json()) as CurrentEvaluationResponse;
        if (this.consumers.size === 0) return;
        this.current = data;
        for (const consumer of this.consumers) {
          consumer.onState(data);
        }
      } catch {
        // Ignore transient background fetch failures
      } finally {
        this.inFlight = null;
      }
    })();

    return this.inFlight;
  }

  private startIfNeeded() {
    if (this.unsubscribeHub) return;

    this.connectionState = sharedRealtimeHub.getState();
    this.unsubscribeHub = sharedRealtimeHub.subscribe({
      events: EVAL_EVENTS,
      onEvent: () => {
        for (const consumer of this.consumers) {
          consumer.onEvent?.();
        }
        void this.fetchCurrent();
      },
      onReconnect: () => {
        void this.fetchCurrent();
      },
      onStatusChange: (next) => {
        this.connectionState = next;
        for (const consumer of this.consumers) {
          consumer.onStatus(next);
        }
        this.syncPoll();
      },
    });

    this.bindListeners();
    this.syncPoll();
    void this.fetchCurrent();
  }

  subscribe(consumer: WindowConsumer): () => void {
    const hadNoConsumers = this.consumers.size === 0;
    this.consumers.add(consumer);
    consumer.onStatus(this.connectionState);
    if (!hadNoConsumers) {
      consumer.onState(this.current);
    }
    this.startIfNeeded();

    return () => {
      this.consumers.delete(consumer);
      if (this.consumers.size === 0) {
        this.clearPoll();
        this.unbindListeners();
        this.unsubscribeHub?.();
        this.unsubscribeHub = null;
        this.inFlight = null;
        this.current = { state: "closed" };
      }
    };
  }

  /** @internal Test helper only. */
  resetForTests() {
    this.clearPoll();
    this.unbindListeners();
    this.unsubscribeHub?.();
    this.unsubscribeHub = null;
    this.consumers.clear();
    this.inFlight = null;
    this.current = { state: "closed" };
    this.connectionState = "reconnecting";
  }
}

export const evaluationWindowStore = new SharedEvaluationWindowStore();

export interface UseEvaluationWindowResult {
  current: CurrentEvaluationResponse;
  connectionState: LiveConnectionState;
}

/**
 * Single shared public-safe hook subscribing to GET /api/evaluations/current
 * via the singleton Realtime channel hub + adaptive polling fallback (3s while
 * visible & reconnecting, 15s while visible & live, paused when hidden) + immediate
 * refetch on focus, visibilitychange, online, and reconnect.
 * Never reads cookies, headers, or session state.
 */
export function useEvaluationWindow(options: {
  enabled: boolean;
  initialState?: CurrentEvaluationResponse;
  previewMode?: boolean;
  onWindowData?: (next: CurrentEvaluationResponse) => void;
  onWindowEvent?: () => void;
}): UseEvaluationWindowResult {
  const {
    enabled,
    initialState = { state: "closed" },
    previewMode = false,
    onWindowData,
    onWindowEvent,
  } = options;

  const [current, setCurrent] = useState<CurrentEvaluationResponse>(
    () => initialState,
  );
  const [connectionState, setConnectionState] = useState<LiveConnectionState>(
    () => (previewMode ? "live" : sharedRealtimeHub.getState()),
  );

  const callbacksRef = useRef({ onWindowData, onWindowEvent });
  useEffect(() => {
    callbacksRef.current = { onWindowData, onWindowEvent };
  }, [onWindowData, onWindowEvent]);

  useEffect(() => {
    if (previewMode || !enabled) return;

    return evaluationWindowStore.subscribe({
      onState: (next) => {
        setCurrent(next);
        callbacksRef.current.onWindowData?.(next);
      },
      onStatus: (next) => {
        setConnectionState(next);
      },
      onEvent: () => {
        callbacksRef.current.onWindowEvent?.();
      },
    });
  }, [enabled, previewMode]);

  return previewMode
    ? { current: initialState, connectionState: "live" }
    : { current, connectionState };
}
