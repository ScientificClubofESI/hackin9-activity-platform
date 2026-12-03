"use client";

import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { REALTIME_CHANNEL } from "@/lib/supabase/realtimeChannel";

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
      window.localStorage.getItem(`${LEGACY_EVAL_SENT_STORAGE_PREFIX}${teamNumber}`) === "1"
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

/**
 * Subscribes a public-safe client component to GET /api/evaluations/current
 * using Realtime "evaluation_window_updated" events plus a 10-second polling
 * fallback. Never reads cookies, headers, or session state.
 */
export function useLiveEvaluationWindow(options: {
  enabled: boolean;
  initialState?: CurrentEvaluationResponse;
  previewMode?: boolean;
  onWindowData?: (next: CurrentEvaluationResponse) => void;
  onWindowEvent?: () => void;
}): CurrentEvaluationResponse {
  const {
    enabled,
    initialState = { state: "closed" },
    previewMode = false,
    onWindowData,
    onWindowEvent,
  } = options;
  const [current, setCurrent] = useState<CurrentEvaluationResponse>(initialState);

  useEffect(() => {
    if (previewMode || !enabled) return;

    let active = true;

    async function fetchCurrent() {
      try {
        const res = await fetch("/api/evaluations/current", {
          cache: "no-store",
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as CurrentEvaluationResponse;
        if (active) {
          setCurrent(data);
          onWindowData?.(data);
        }
      } catch {
        // Ignore transient background fetch failures
      }
    }

    void fetchCurrent();

    const supabase = getSupabaseBrowserClient();
    const channel = supabase
      .channel(REALTIME_CHANNEL)
      .on("broadcast", { event: "evaluation_window_updated" }, () => {
        onWindowEvent?.();
        void fetchCurrent();
      })
      .subscribe();

    const fallbackInterval = setInterval(() => {
      void fetchCurrent();
    }, 10_000);

    return () => {
      active = false;
      clearInterval(fallbackInterval);
      void supabase.removeChannel(channel);
    };
  }, [enabled, onWindowData, onWindowEvent, previewMode]);

  return previewMode ? initialState : current;
}
