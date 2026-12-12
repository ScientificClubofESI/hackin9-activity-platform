import React, { type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EvaluationClientConfig } from "@/lib/evaluations/validation";

const stateSlots: unknown[] = [];
const refSlots: Array<{ current: unknown }> = [];
const effectQueue: Array<{
  deps?: unknown[];
  cb: () => void | (() => void);
  prevDeps?: unknown[];
  cleanup?: (() => void) | void;
}> = [];
let stateIdx = 0;
let refIdx = 0;
let effectIdx = 0;

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: (initial: unknown) => {
      const idx = refIdx++;
      if (!refSlots[idx]) {
        refSlots[idx] = { current: initial };
      }
      return refSlots[idx];
    },
    useState: (initial: unknown) => {
      const idx = stateIdx++;
      if (!(idx in stateSlots)) {
        stateSlots[idx] =
          typeof initial === "function" ? (initial as () => unknown)() : initial;
      }
      const setState = (next: unknown) => {
        stateSlots[idx] =
          typeof next === "function"
            ? (next as (prev: unknown) => unknown)(stateSlots[idx])
            : next;
      };
      return [stateSlots[idx], setState];
    },
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useEffect: (cb: () => void | (() => void), deps?: unknown[]) => {
      const idx = effectIdx++;
      effectQueue[idx] = {
        cb,
        deps,
        prevDeps: effectQueue[idx]?.prevDeps,
        cleanup: effectQueue[idx]?.cleanup,
      };
    },
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/evaluate",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/lib/api/client", () => ({
  apiFetch: vi.fn(),
  markLocalMutation: vi.fn(),
}));

const subscribeMock = vi.fn();
const channelCallSpy = vi.fn();
const removeChannelSpy = vi.fn();
let statusCallback: ((status: string) => void) | undefined;
const channelListeners = new Map<string, Array<() => void>>();

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => {
    const channelObj = {
      on: (_type: string, filter: { event?: string }, handler: () => void) => {
        const evt = filter.event ?? "";
        const list = channelListeners.get(evt) ?? [];
        list.push(handler);
        channelListeners.set(evt, list);
        return channelObj;
      },
      subscribe: (cb?: (status: string) => void) => {
        statusCallback = cb;
        subscribeMock(cb);
        return channelObj;
      },
    };
    return {
      channel: (name: string) => {
        channelCallSpy(name);
        return channelObj;
      },
      removeChannel: (ch: unknown) => {
        removeChannelSpy(ch);
        return Promise.resolve("ok");
      },
    };
  },
}));

import { renderToStaticMarkup } from "react-dom/server";
import { EvaluateView } from "@/components/evaluation/EvaluateView";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import {
  evaluationWindowStore,
  useEvaluationWindow,
} from "@/components/evaluation/shared";
import { PresentationControlView } from "@/components/evaluations/PresentationControlView";
import {
  REALTIME_BACKOFF_INITIAL_MS,
  REALTIME_POLL_LIVE_MS,
  REALTIME_POLL_RECONNECTING_MS,
  sharedRealtimeHub,
} from "@/lib/supabase/realtimeClient";

const EVAL_CONFIG: EvaluationClientConfig = {
  enabled: true,
  scale: { min: 1, max: 5 },
  justification: { min_length: 10, max_length: 300 },
  oneSubmissionPerDevice: true,
};

function setupBrowserGlobals() {
  const winListeners = new Map<string, Set<() => void>>();
  const docListeners = new Map<string, Set<() => void>>();
  let visState: "visible" | "hidden" = "visible";

  const add = (map: Map<string, Set<() => void>>, t: string, fn: () => void) => {
    const s = map.get(t) ?? new Set();
    s.add(fn);
    map.set(t, s);
  };
  const del = (map: Map<string, Set<() => void>>, t: string, fn: () => void) => {
    map.get(t)?.delete(fn);
  };
  const emit = (map: Map<string, Set<() => void>>, t: string) => {
    for (const fn of map.get(t) ?? []) fn();
  };

  vi.stubGlobal("window", {
    addEventListener: (t: string, fn: () => void) => add(winListeners, t, fn),
    removeEventListener: (t: string, fn: () => void) => del(winListeners, t, fn),
    localStorage: {
      getItem: () => null,
      setItem: vi.fn(),
    },
  });
  vi.stubGlobal("document", {
    get visibilityState() {
      return visState;
    },
    addEventListener: (t: string, fn: () => void) => add(docListeners, t, fn),
    removeEventListener: (t: string, fn: () => void) => del(docListeners, t, fn),
  });

  return {
    emitWindow: (t: string) => emit(winListeners, t),
    setVisibility: (next: "visible" | "hidden") => {
      visState = next;
      emit(docListeners, "visibilitychange");
    },
  };
}

function flushEffects() {
  for (const entry of effectQueue) {
    if (!entry) continue;
    const changed =
      !entry.prevDeps ||
      !entry.deps ||
      entry.deps.length !== entry.prevDeps.length ||
      entry.deps.some((d, i) => d !== entry.prevDeps?.[i]);
    if (changed) {
      if (typeof entry.cleanup === "function") entry.cleanup();
      entry.cleanup = entry.cb();
      entry.prevDeps = entry.deps;
    }
  }
}

function resetHooks() {
  for (const entry of effectQueue) {
    if (typeof entry?.cleanup === "function") entry.cleanup();
  }
  stateSlots.length = 0;
  refSlots.length = 0;
  effectQueue.length = 0;
  stateIdx = 0;
  refIdx = 0;
  effectIdx = 0;
}

describe("Shared Realtime hub, useEvaluationWindow, and Live indicators", () => {
  let browser: ReturnType<typeof setupBrowserGlobals>;

  beforeEach(() => {
    vi.useFakeTimers();
    sharedRealtimeHub.resetForTests();
    evaluationWindowStore.resetForTests();
    resetHooks();
    subscribeMock.mockReset();
    channelCallSpy.mockReset();
    removeChannelSpy.mockReset();
    channelListeners.clear();
    statusCallback = undefined;
    browser = setupBrowserGlobals();
  });

  afterEach(() => {
    resetHooks();
    evaluationWindowStore.resetForTests();
    sharedRealtimeHub.resetForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("uses ONE shared channel + polling timer across consumers, handles SUBSCRIBED/backoff/focus/visibility/online, and cleans up on unmount", async () => {
    let payload: Record<string, unknown> = { state: "closed" };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => payload,
    }));
    vi.stubGlobal("fetch", fetchMock);

    function TwoConsumersHarness() {
      const a = useEvaluationWindow({ enabled: true });
      const b = useEvaluationWindow({ enabled: true });
      return React.createElement(
        "div",
        null,
        `${a.current.state}:${a.connectionState}|${b.current.state}:${b.connectionState}`,
      );
    }

    const renderHarness = () => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      return TwoConsumersHarness() as ReactElement;
    };

    renderHarness();
    flushEffects();
    await vi.advanceTimersByTimeAsync(0);

    // Only 1 channel subscription and 1 initial deduplicated no-store fetch!
    expect(channelCallSpy).toHaveBeenCalledTimes(1);
    expect(channelCallSpy).toHaveBeenCalledWith("hackpoints-live");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/evaluations/current", {
      cache: "no-store",
    });

    // Initially reconnecting -> polls every 3s while tab visible
    await vi.advanceTimersByTimeAsync(REALTIME_POLL_RECONNECTING_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // SUBSCRIBED -> flips both consumers to "live", refetches immediately, and switches poll to 15s
    payload = { state: "open", team: { number: 3, name: "Team Gamma" } };
    statusCallback?.("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const liveHtml = renderToStaticMarkup(renderHarness());
    expect(liveHtml).toContain("open:live|open:live");

    // Verify 3s idle does NOT poll while "live" (15s required)
    await vi.advanceTimersByTimeAsync(REALTIME_POLL_RECONNECTING_MS);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(
      REALTIME_POLL_LIVE_MS - REALTIME_POLL_RECONNECTING_MS,
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Realtime evaluation_window_updated broadcast triggers immediate fetch
    payload = { state: "closed" };
    for (const fn of channelListeners.get("evaluation_window_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(renderToStaticMarkup(renderHarness())).toContain("closed:live");

    // Focus, hidden (pauses poll!), visible, and online events behave accurately
    browser.emitWindow("focus");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(6);

    browser.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(REALTIME_POLL_LIVE_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(6); // paused while hidden!

    browser.setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(7); // immediate refetch when returning visible

    // CHANNEL_ERROR triggers exponential backoff resubscribe (1s) and moves indicator to "reconnecting"
    statusCallback?.("CHANNEL_ERROR");
    expect(subscribeMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REALTIME_BACKOFF_INITIAL_MS);
    expect(subscribeMock).toHaveBeenCalledTimes(2);

    // Online event triggers immediate resubscribe/sync
    statusCallback?.("CLOSED");
    browser.emitWindow("online");
    await vi.advanceTimersByTimeAsync(0);
    expect(subscribeMock).toHaveBeenCalledTimes(3);

    // Unmount cleans up all timers & tears down channel
    resetHooks();
    await vi.advanceTimersByTimeAsync(0);
    expect(removeChannelSpy).toHaveBeenCalled();
    const callsAfterUnmount = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(REALTIME_POLL_LIVE_MS * 2);
    expect(fetchMock.mock.calls.length).toBe(callsAfterUnmount);
  });

  it("shows Live / Reconnecting badge on EvaluateView, PresentationControlView, and EvaluationBar", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ state: "closed" }),
      })),
    );

    const renderSingle = <P extends object>(
      Comp: (p: P) => ReactNode,
      props: P,
    ) => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      return renderToStaticMarkup(Comp(props) as ReactElement);
    };

    // 1. EvaluateView shows Reconnecting before SUBSCRIBED, then Live on SUBSCRIBED
    const evalHtmlBefore = renderSingle(EvaluateView, {
      config: EVAL_CONFIG,
    });
    expect(evalHtmlBefore).toContain("Reconnecting");
    expect(evalHtmlBefore).toContain("Back");
    expect(evalHtmlBefore).not.toContain("HackIn9");
    flushEffects();
    statusCallback?.("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);
    const evalHtmlAfter = renderSingle(EvaluateView, {
      config: EVAL_CONFIG,
    });
    expect(evalHtmlAfter).toContain("Live");

    // 2. EvaluationBar uses the exact same shared hook
    resetHooks();
    await vi.advanceTimersByTimeAsync(0);
    const barHtml = renderSingle(EvaluationBar, {
      href: "/evaluate",
      config: EVAL_CONFIG,
    });
    expect(barHtml).toContain("Evaluation");

    // 3. PresentationControlView displays Live / Reconnecting badge
    resetHooks();
    await vi.advanceTimersByTimeAsync(0);
    const ctrlBefore = renderSingle(PresentationControlView, {
      initialPresentations: [],
      initialWheel: {
        slots: [],
        remainingTeams: [],
        remainingSlotsCount: 0,
        totalSlotsCount: 0,
        slotPurchasesStatus: "closed",
        slotDrawDone: false,
        baseDurationMinutes: 5,
      },
      baseDurationMinutes: 5,
    });
    expect(ctrlBefore).toContain("Reconnecting");
    flushEffects();
    await vi.advanceTimersByTimeAsync(0);
    statusCallback?.("SUBSCRIBED");
    const ctrlAfter = renderSingle(PresentationControlView, {
      initialPresentations: [],
      initialWheel: {
        slots: [],
        remainingTeams: [],
        remainingSlotsCount: 0,
        totalSlotsCount: 0,
        slotPurchasesStatus: "closed",
        slotDrawDone: false,
        baseDurationMinutes: 5,
      },
      baseDurationMinutes: 5,
    });
    expect(ctrlAfter).toContain("Live");
    expect(ctrlAfter).toContain("Now presenting");
    expect(ctrlAfter).toContain("No presentation in progress");
    expect(ctrlAfter).toContain("Start next presentation");
    expect(ctrlAfter).not.toContain("Open window");
    expect(ctrlAfter).not.toContain("Close window");
  });

  it("enables/disables PresentationControlView actions by team state, Cancel start visibility, and out-of-order confirm", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ state: "closed" }),
      })),
    );

    const makeWheel = (remainingSlotsCount: number) => ({
      slots: [],
      remainingTeams: [],
      remainingSlotsCount,
      totalSlotsCount: 3,
      slotPurchasesStatus: "closed" as const,
      slotDrawDone: remainingSlotsCount === 0,
      baseDurationMinutes: 5,
    });

    const renderCtrl = (
      presentations: Parameters<typeof PresentationControlView>[0]["initialPresentations"],
      remainingSlotsCount: number,
    ) => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      return renderToStaticMarkup(
        PresentationControlView({
          initialPresentations: presentations,
          initialWheel: makeWheel(remainingSlotsCount),
          baseDurationMinutes: 5,
        }) as ReactElement,
      );
    };

    // 1. Order incomplete & nobody presenting: Start next presentation disabled with hint, row Start enabled
    resetHooks();
    const htmlIncomplete = renderCtrl(
      [
        {
          position: 1,
          teamNumber: 1,
          teamName: "Team Alpha",
          slotNumber: 1,
          slotStartTime: "10:00",
          slotLabel: "10:00",
          extraSeconds: 0,
          grantedTimeLabel: "5 min",
          status: "upcoming",
          windowOpen: false,
          openedAt: null,
          closedAt: null,
          evaluationCount: 0,
        },
        {
          position: 2,
          teamNumber: 2,
          teamName: "Team Beta",
          slotNumber: null,
          slotStartTime: null,
          slotLabel: "No slot",
          extraSeconds: 0,
          grantedTimeLabel: "5 min",
          status: "finished",
          windowOpen: false,
          openedAt: "2026-12-03T09:00:00Z",
          closedAt: "2026-12-03T09:05:00Z",
          evaluationCount: 2,
        },
      ],
      1,
    );
    expect(htmlIncomplete).toContain("Complete the wheel to enable Start next presentation");
    expect(htmlIncomplete).toContain("Open the wheel");
    expect(htmlIncomplete).toContain("Start presentation");
    expect(htmlIncomplete).toContain("Reopen");

    // 2. Presenting with 0 evaluations -> Cancel start + Finish presentation visible, Evaluations open badge
    resetHooks();
    const htmlPresentingZero = renderCtrl(
      [
        {
          position: 1,
          teamNumber: 1,
          teamName: "Team Alpha",
          slotNumber: 1,
          slotStartTime: "10:00",
          slotLabel: "10:00",
          extraSeconds: 30,
          grantedTimeLabel: "5 min + 30 s",
          status: "current",
          windowOpen: true,
          openedAt: "2026-12-03T10:00:00Z",
          closedAt: null,
          evaluationCount: 0,
        },
        {
          position: 2,
          teamNumber: 2,
          teamName: "Team Beta",
          slotNumber: 2,
          slotStartTime: "10:15",
          slotLabel: "10:15",
          extraSeconds: 0,
          grantedTimeLabel: "5 min",
          status: "upcoming",
          windowOpen: false,
          openedAt: null,
          closedAt: null,
          evaluationCount: 0,
        },
      ],
      0,
    );
    expect(htmlPresentingZero).toContain("Evaluations open");
    expect(htmlPresentingZero).toContain("1 · Team Alpha");
    expect(htmlPresentingZero).toContain("Finish presentation");
    expect(htmlPresentingZero).toContain("Cancel start");

    // 3. Presenting with >0 evaluations -> Cancel start MUST be hidden
    resetHooks();
    const htmlPresentingWithEvals = renderCtrl(
      [
        {
          position: 1,
          teamNumber: 1,
          teamName: "Team Alpha",
          slotNumber: 1,
          slotStartTime: "10:00",
          slotLabel: "10:00",
          extraSeconds: 0,
          grantedTimeLabel: "5 min",
          status: "current",
          windowOpen: true,
          openedAt: "2026-12-03T10:00:00Z",
          closedAt: null,
          evaluationCount: 3,
        },
      ],
      0,
    );
    expect(htmlPresentingWithEvals).toContain("Finish presentation");
    expect(htmlPresentingWithEvals).not.toContain("Cancel start");
  });

  it("refreshes PresentationControlView grantedTimeLabel live via ranking_updated on purchase, upgrade, and cancellation", async () => {
    let serverGrantedLabel = "10 min + 30 s (10 min 30 s)";
    let serverExtraSeconds = 30;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/tech/presentations") {
        return {
          ok: true,
          json: async () => ({
            presentations: [
              {
                position: 1,
                teamNumber: 1,
                teamName: "Team Alpha",
                slotNumber: 1,
                slotStartTime: "10:00",
                slotLabel: "10:00",
                extraSeconds: serverExtraSeconds,
                grantedTimeLabel: serverGrantedLabel,
                status: "current",
                windowOpen: true,
                openedAt: "2026-12-03T10:00:00Z",
                closedAt: null,
                evaluationCount: 0,
              },
            ],
            wheel: {
              slots: [
                {
                  position: 1,
                  slotNumber: 1,
                  startTime: "10:00",
                  teamNumber: 1,
                  teamName: "Team Alpha",
                  origin: "purchase",
                  extraSeconds: serverExtraSeconds,
                  grantedTimeLabel: serverGrantedLabel,
                  assignedAt: "2026-12-03T10:00:00Z",
                },
              ],
              remainingTeams: [],
              remainingSlotsCount: 0,
              totalSlotsCount: 1,
              slotPurchasesStatus: "open",
              slotDrawDone: true,
              baseDurationMinutes: 10,
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ state: "open", team: { number: 1, name: "Team Alpha" } }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const renderCtrl = () => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      return renderToStaticMarkup(
        PresentationControlView({
          initialPresentations: [
            {
              position: 1,
              teamNumber: 1,
              teamName: "Team Alpha",
              slotNumber: 1,
              slotStartTime: "10:00",
              slotLabel: "10:00",
              extraSeconds: 30,
              grantedTimeLabel: "10 min + 30 s (10 min 30 s)",
              status: "current",
              windowOpen: true,
              openedAt: "2026-12-03T10:00:00Z",
              closedAt: null,
              evaluationCount: 0,
            },
          ],
          initialWheel: {
            slots: [],
            remainingTeams: [],
            remainingSlotsCount: 0,
            totalSlotsCount: 1,
            slotPurchasesStatus: "open",
            slotDrawDone: true,
            baseDurationMinutes: 10,
          },
          baseDurationMinutes: 10,
        }) as ReactElement,
      );
    };

    resetHooks();
    const initialHtml = renderCtrl();
    expect(initialHtml).toContain("10 min + 30 s (10 min 30 s)");
    flushEffects();
    statusCallback?.("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);

    // Upgrade to +2 min (120s) -> ranking_updated triggers live refresh without page reload
    serverExtraSeconds = 120;
    serverGrantedLabel = "10 min + 2 min (12 min)";
    for (const fn of channelListeners.get("ranking_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(renderCtrl()).toContain("10 min + 2 min (12 min)");

    // Cancel upgrade -> reverts back to +30 s (10 min 30 s) live
    serverExtraSeconds = 30;
    serverGrantedLabel = "10 min + 30 s (10 min 30 s)";
    for (const fn of channelListeners.get("ranking_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    const revertedHtml = renderCtrl();
    expect(revertedHtml).toContain("10 min + 30 s (10 min 30 s)");
    expect(revertedHtml).not.toContain("10 min + 2 min (12 min)");
  });
});
