import React, { type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TechEvaluationsByTeam } from "@/lib/evaluations/service";
import type { ExportableEvaluationRow } from "@/lib/evaluations/exportFormatters";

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
    useId: () => "live-eval-select-id",
    useMemo: <T,>(fn: () => T) => fn(),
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
  usePathname: () => "/tech/evaluations/live",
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

const apiFetchMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

const channelListeners = new Map<string, Array<() => void>>();
let statusCb: ((status: string) => void) | undefined;

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => {
    const channelObj = {
      on: (_t: string, filter: { event?: string }, handler: () => void) => {
        const evt = filter.event ?? "";
        const list = channelListeners.get(evt) ?? [];
        list.push(handler);
        channelListeners.set(evt, list);
        return channelObj;
      },
      subscribe: (cb?: (status: string) => void) => {
        statusCb = cb;
        return channelObj;
      },
    };
    return {
      channel: () => channelObj,
      removeChannel: vi.fn().mockResolvedValue("ok"),
    };
  },
}));

import { renderToStaticMarkup } from "react-dom/server";
import {
  CurrentTeamButton,
  LiveEvaluationsView,
} from "@/components/evaluations/LiveEvaluationsView";
import { evaluationWindowStore } from "@/components/evaluation/shared";
import { sharedRealtimeHub } from "@/lib/supabase/realtimeClient";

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

function collectElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>>[] {
  const found: ReactElement<Record<string, unknown>>[] = [];
  const visit = (cur: ReactNode) => {
    if (!cur || typeof cur !== "object") return;
    if (Array.isArray(cur)) {
      for (const c of cur) visit(c);
      return;
    }
    if ("type" in cur && "props" in cur) {
      const el = cur as ReactElement<Record<string, unknown>>;
      if (predicate(el)) found.push(el);
      if (el.props?.children !== undefined) {
        visit(el.props.children as ReactNode);
      }
    }
  };
  visit(node);
  return found;
}

function makeTeams(): {
  teams: TechEvaluationsByTeam[];
  exportRows: ExportableEvaluationRow[];
} {
  const evalAId = "11111111-1111-4111-8111-111111111111";
  const evalBId = "22222222-2222-4222-8222-222222222222";
  const teams: TechEvaluationsByTeam[] = [
    {
      teamNumber: 1,
      teamName: "Team Alpha",
      status: "upcoming",
      slotLabel: "10:00",
      stats: {
        totalCount: 1,
        visibleCount: 0,
        hiddenCount: 1,
        averageScore: 4,
        distribution: [
          { score: 1, count: 0 },
          { score: 2, count: 0 },
          { score: 3, count: 0 },
          { score: 4, count: 1 },
          { score: 5, count: 0 },
        ],
      },
      items: [
        {
          id: evalAId,
          score: 4,
          justification: "Secret hidden text",
          hidden: true,
        },
      ],
    },
    {
      teamNumber: 2,
      teamName: "Team Beta",
      status: "upcoming",
      slotLabel: "10:15",
      stats: {
        totalCount: 1,
        visibleCount: 1,
        hiddenCount: 0,
        averageScore: 5,
        distribution: [
          { score: 1, count: 0 },
          { score: 2, count: 0 },
          { score: 3, count: 0 },
          { score: 4, count: 0 },
          { score: 5, count: 1 },
        ],
      },
      items: [
        {
          id: evalBId,
          score: 5,
          justification: "Strong demo from Team Beta",
          hidden: false,
        },
      ],
    },
  ];
  const exportRows: ExportableEvaluationRow[] = [
    {
      teamNumber: 1,
      teamName: "Team Alpha",
      score: 4,
      justification: "Secret hidden text",
      hidden: true,
    },
    {
      teamNumber: 2,
      teamName: "Team Beta",
      score: 5,
      justification: "Strong demo from Team Beta",
      hidden: false,
    },
  ];
  return { teams, exportRows };
}

describe("LiveEvaluationsView Current team follow mode", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sharedRealtimeHub.resetForTests();
    evaluationWindowStore.resetForTests();
    resetHooks();
    channelListeners.clear();
    statusCb = undefined;
    apiFetchMock.mockReset();

    const docListeners = new Map<string, Set<() => void>>();
    const winListeners = new Map<string, Set<() => void>>();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (t: string, fn: () => void) => {
        const s = docListeners.get(t) ?? new Set();
        s.add(fn);
        docListeners.set(t, s);
      },
      removeEventListener: (t: string, fn: () => void) => {
        docListeners.get(t)?.delete(fn);
      },
    });
    vi.stubGlobal("window", {
      addEventListener: (t: string, fn: () => void) => {
        const s = winListeners.get(t) ?? new Set();
        s.add(fn);
        winListeners.set(t, s);
      },
      removeEventListener: (t: string, fn: () => void) => {
        winListeners.get(t)?.delete(fn);
      },
    });
  });

  afterEach(() => {
    resetHooks();
    evaluationWindowStore.resetForTests();
    sharedRealtimeHub.resetForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function renderView(teams: TechEvaluationsByTeam[], exportRows: ExportableEvaluationRow[]) {
    stateIdx = 0;
    refIdx = 0;
    effectIdx = 0;
    const tree = LiveEvaluationsView({
      eventName: "HackIn9",
      initialScale: { min: 1, max: 5 },
      initialTeams: teams,
      initialExportRows: exportRows,
    }) as ReactElement;
    const html = renderToStaticMarkup(tree);
    return { tree, html };
  }

  it("disables Current team when closed, follows presenting team via single-team query, preserves Finished card, and restores select state", async () => {
    const { teams, exportRows } = makeTeams();
    let currentEvalRes: Record<string, unknown> = { state: "closed" };
    let team1Data: TechEvaluationsByTeam = {
      ...teams[0],
      status: "upcoming",
    };
    let team2Data: TechEvaluationsByTeam = {
      ...teams[1],
      status: "upcoming",
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/evaluations/current") {
        return { ok: true, json: async () => currentEvalRes };
      }
      if (url === "/api/tech/evaluations?team=2") {
        return {
          ok: true,
          json: async () => ({
            scale: { min: 1, max: 5 },
            teams: [team2Data],
            exportRows: exportRows.filter((r) => r.teamNumber === 2),
          }),
        };
      }
      if (url === "/api/tech/evaluations?team=1") {
        return {
          ok: true,
          json: async () => ({
            scale: { min: 1, max: 5 },
            teams: [team1Data],
            exportRows: exportRows.filter((r) => r.teamNumber === 1),
          }),
        };
      }
      if (url === "/api/tech/evaluations") {
        return {
          ok: true,
          json: async () => ({
            scale: { min: 1, max: 5 },
            teams: [team1Data, team2Data],
            exportRows,
          }),
        };
      }
      throw new Error(`Unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    // 1. No presentation in progress -> button disabled with hint, both cards visible
    const initial = renderView(teams, exportRows);
    expect(initial.html).toContain("No presentation in progress");
    expect(initial.html).toContain("Strong demo from Team Beta");
    expect(initial.html).toContain("Secret hidden text");
    expect(initial.html).toContain("Hidden");
    // No IDs or timestamps rendered in DOM
    expect(initial.html).not.toContain("11111111-1111-4111-8111-111111111111");
    expect(initial.html).not.toContain("created_at");

    expect(initial.html).toContain('disabled=""');
    expect(initial.html).toContain('aria-pressed="false"');

    flushEffects();
    statusCb?.("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(0);

    // Manually pre-select Team 1 in Filter team first (to verify toggling Current team on/off restores Team 1)
    const selectEls = collectElements(
      renderView(teams, exportRows).tree,
      (el) => el.props?.label === "Filter team",
    );
    expect(selectEls).toHaveLength(1);
    (selectEls[0].props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "1" },
    });

    // 2. Team 2 starts presenting via Realtime -> Current team button enabled with Team Beta label
    team2Data = { ...team2Data, status: "current" };
    currentEvalRes = {
      state: "open",
      team: { number: 2, name: "Team Beta" },
    };
    for (const fn of channelListeners.get("evaluation_window_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);

    const openBeforeClick = renderView(teams, exportRows);
    expect(openBeforeClick.html).toContain("Current team · 2 · Team Beta");
    const activeBtn = collectElements(
      openBeforeClick.tree,
      (el) => el.type === CurrentTeamButton,
    )[0];
    expect(activeBtn.props.active).toBe(false);

    // Press Current team -> switches to follow mode (ONLY Team Beta card visible) using ?team=2 single query
    fetchMock.mockClear();
    (activeBtn.props.onClick as () => void)();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      fetchMock.mock.calls.some((c) => c[0] === "/api/tech/evaluations?team=2"),
    ).toBe(true);
    expect(
      fetchMock.mock.calls.some((c) => c[0] === "/api/tech/evaluations"),
    ).toBe(false);

    const followingBeta = renderView(teams, exportRows);
    expect(followingBeta.html).toContain("Strong demo from Team Beta");
    expect(followingBeta.html).not.toContain("Secret hidden text");
    expect(followingBeta.html).toContain('aria-pressed="true"');
    const followSelect = collectElements(
      followingBeta.tree,
      (el) => el.props?.label === "Filter team",
    )[0];
    expect(followSelect.props.value).toBe("follow_current");

    // 3. Team 2 finishes (no presentation active) -> stays on Team Beta card showing Finished badge
    team2Data = { ...team2Data, status: "finished" };
    currentEvalRes = { state: "closed" };
    for (const fn of channelListeners.get("evaluation_window_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    const finishedFollowed = renderView(teams, exportRows);
    expect(finishedFollowed.html).toContain("Strong demo from Team Beta");
    expect(finishedFollowed.html).toContain("Finished");
    expect(finishedFollowed.html).not.toContain("Secret hidden text");

    // 4. Next team (Team 1) starts -> automatically moves to Team 1 using ?team=1!
    team1Data = { ...team1Data, status: "current" };
    currentEvalRes = {
      state: "open",
      team: { number: 1, name: "Team Alpha" },
    };
    fetchMock.mockClear();
    for (const fn of channelListeners.get("evaluation_window_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(
      fetchMock.mock.calls.some((c) => c[0] === "/api/tech/evaluations?team=1"),
    ).toBe(true);
    const followedAlpha = renderView(teams, exportRows);
    expect(followedAlpha.html).toContain("Secret hidden text");
    expect(followedAlpha.html).toContain("Hidden");
    expect(followedAlpha.html).not.toContain("Strong demo from Team Beta");

    // 5. Clicking Current team button again turns follow mode OFF and restores previous select ("1")
    const pressedBtn = collectElements(
      followedAlpha.tree,
      (el) => el.type === CurrentTeamButton,
    )[0];
    expect(pressedBtn.props.active).toBe(true);
    (pressedBtn.props.onClick as () => void)();
    await vi.advanceTimersByTimeAsync(0);

    const restoredSelect = renderView(teams, exportRows);
    const restoredFilter = collectElements(
      restoredSelect.tree,
      (el) => el.props?.label === "Filter team",
    )[0];
    expect(restoredFilter.props.value).toBe("1");

    // 6. Re-enable follow mode, then choose "all" in Filter team -> turns follow mode OFF cleanly
    const reBtn = collectElements(
      restoredSelect.tree,
      (el) => el.type === CurrentTeamButton,
    )[0];
    (reBtn.props.onClick as () => void)();
    await vi.advanceTimersByTimeAsync(0);

    const reSelect = collectElements(
      renderView(teams, exportRows).tree,
      (el) => el.props?.label === "Filter team",
    )[0];
    expect(reSelect.props.value).toBe("follow_current");
    (reSelect.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "all" },
    });
    await vi.advanceTimersByTimeAsync(0);

    const allHtml = renderView(teams, exportRows).html;
    expect(allHtml).toContain("Secret hidden text");
    expect(allHtml).toContain("Strong demo from Team Beta");
    expect(allHtml).not.toContain("11111111-1111-4111-8111-111111111111");
  });
});
