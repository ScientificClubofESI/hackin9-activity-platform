import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { WheelOrderRow, WheelSnapshot } from "@/lib/wheel/wheelState";

type HookMode = "wheel" | "winner" | "passthrough";

const reactHarness = {
  mode: "passthrough" as HookMode,
  states: {
    wheel: [] as unknown[],
    winner: [] as unknown[],
  },
  refs: {
    wheel: [] as { current: unknown }[],
    winner: [] as { current: unknown }[],
  },
  effectDeps: {
    wheel: [] as (readonly unknown[] | undefined)[],
    winner: [] as (readonly unknown[] | undefined)[],
  },
  effectCleanups: {
    wheel: [] as ((() => void) | undefined)[],
    winner: [] as ((() => void) | undefined)[],
  },
  pendingEffects: [] as {
    scope: "wheel" | "winner";
    index: number;
    effect: () => void | (() => void);
  }[],
  cursors: {
    wheel: { state: 0, ref: 0, effect: 0 },
    winner: { state: 0, ref: 0, effect: 0 },
  },
  resetAll() {
    this.states.wheel = [];
    this.states.winner = [];
    this.refs.wheel = [];
    this.refs.winner = [];
    this.effectDeps.wheel = [];
    this.effectDeps.winner = [];
    for (const c of this.effectCleanups.wheel) c?.();
    for (const c of this.effectCleanups.winner) c?.();
    this.effectCleanups.wheel = [];
    this.effectCleanups.winner = [];
    this.pendingEffects = [];
    this.cursors.wheel = { state: 0, ref: 0, effect: 0 };
    this.cursors.winner = { state: 0, ref: 0, effect: 0 };
  },
  beginRender(scope: "wheel" | "winner") {
    this.mode = scope;
    this.cursors[scope] = { state: 0, ref: 0, effect: 0 };
  },
  endRender() {
    this.mode = "passthrough";
  },
  flushEffects() {
    const queue = this.pendingEffects.splice(0, this.pendingEffects.length);
    for (const item of queue) {
      this.effectCleanups[item.scope][item.index]?.();
      const cleanup = item.effect();
      this.effectCleanups[item.scope][item.index] =
        typeof cleanup === "function" ? cleanup : undefined;
    }
  },
};

function depsEqual(
  a: readonly unknown[] | undefined,
  b: readonly unknown[] | undefined,
): boolean {
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  return a.every((item, idx) => Object.is(item, b[idx]));
}

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useId: () => "wheel-test-id",
    useState: (initial: unknown) => {
      if (reactHarness.mode === "passthrough") {
        const val = typeof initial === "function" ? (initial as () => unknown)() : initial;
        return [val, vi.fn()];
      }
      const scope = reactHarness.mode;
      const idx = reactHarness.cursors[scope].state++;
      const arr = reactHarness.states[scope];
      if (!(idx in arr)) {
        arr[idx] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      }
      const setState = (next: unknown) => {
        const prev = arr[idx];
        arr[idx] = typeof next === "function" ? (next as (p: unknown) => unknown)(prev) : next;
      };
      return [arr[idx], setState];
    },
    useRef: (initial: unknown) => {
      if (reactHarness.mode === "passthrough") {
        return { current: initial };
      }
      const scope = reactHarness.mode;
      const idx = reactHarness.cursors[scope].ref++;
      const arr = reactHarness.refs[scope];
      if (!(idx in arr)) {
        arr[idx] = { current: initial };
      }
      return arr[idx];
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useSyncExternalStore: (
      subscribe: (onChange: () => void) => () => void,
      getSnapshot: () => unknown,
      getServerSnapshot?: () => unknown,
    ) => {
      void subscribe;
      return typeof window !== "undefined"
        ? getSnapshot()
        : getServerSnapshot
          ? getServerSnapshot()
          : getSnapshot();
    },
    useEffect: (
      effect: () => void | (() => void),
      deps?: readonly unknown[],
    ) => {
      if (reactHarness.mode === "passthrough") {
        return;
      }
      const scope = reactHarness.mode;
      const idx = reactHarness.cursors[scope].effect++;
      const prevDeps = reactHarness.effectDeps[scope][idx];
      if (deps === undefined || !depsEqual(prevDeps, deps)) {
        reactHarness.effectDeps[scope][idx] = deps;
        reactHarness.pendingEffects.push({ scope, index: idx, effect });
      }
    },
  };
});

vi.mock("next/link", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    default: ({
      href,
      children,
      ...rest
    }: {
      href: string;
      children?: ReactNode;
      [key: string]: unknown;
    }) => actual.createElement("a", { href, ...rest }, children),
  };
});

vi.mock("@/components/tech/OrganizerContext", () => ({
  useOrganizer: () => ({ organizer: "Hamza", setOrganizer: vi.fn() }),
}));

const wheelChannelListeners = new Map<string, Array<() => void>>();

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => {
    const channelObj = {
      on: (_type: string, filter: { event?: string }, handler: () => void) => {
        const evt = filter.event ?? "";
        const list = wheelChannelListeners.get(evt) ?? [];
        list.push(handler);
        wheelChannelListeners.set(evt, list);
        return channelObj;
      },
      subscribe: (cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return channelObj;
      },
    };
    return {
      channel: () => channelObj,
      removeChannel: vi.fn(async () => "ok"),
    };
  },
}));

const apiFetchMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  markLocalMutation: vi.fn(),
}));

const soundSpies = {
  setMuted: vi.fn(),
  playWhoosh: vi.fn(),
  playTick: vi.fn(),
  playChime: vi.fn(),
  close: vi.fn(),
};
vi.mock("@/lib/wheel/sound", () => ({
  WHEEL_MUTE_STORAGE_KEY: "hackpoints_wheel_muted",
  WheelSoundEngine: class {
    setMuted = soundSpies.setMuted;
    playWhoosh = soundSpies.playWhoosh;
    playTick = soundSpies.playTick;
    playChime = soundSpies.playChime;
    close = soundSpies.close;
  },
}));

import { renderToStaticMarkup } from "react-dom/server";
import {
  WheelView,
  FULLSCREEN_CONTROLS_IDLE_MS,
  AUTO_REVEAL_LAST_TEAM,
} from "@/components/evaluations/WheelView";
import {
  WinnerPopup,
  WINNER_POPUP_DURATION_MS,
  WINNER_POPUP_EXIT_MS,
} from "@/components/evaluations/WinnerPopup";

interface ListenerEntry {
  fn: EventListenerOrEventListenerObject;
  capture: boolean;
}

function createBrowserEnv(initialReducedMotion = false) {
  let reducedMotion = initialReducedMotion;
  const storage = new Map<string, string>();
  const windowListeners = new Map<string, Set<ListenerEntry>>();
  const documentListeners = new Map<string, Set<ListenerEntry>>();
  const mediaListeners = new Set<() => void>();

  const add = (
    map: Map<string, Set<ListenerEntry>>,
    type: string,
    fn: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    let set = map.get(type);
    if (!set) {
      set = new Set();
      map.set(type, set);
    }
    set.add({ fn, capture });
  };

  const remove = (
    map: Map<string, Set<ListenerEntry>>,
    type: string,
    fn: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) => {
    const capture = typeof options === "boolean" ? options : Boolean(options?.capture);
    const set = map.get(type);
    if (!set) return;
    for (const entry of set) {
      if (entry.fn === fn && entry.capture === capture) {
        set.delete(entry);
      }
    }
  };

  const dispatchWindow = (type: string, eventInit: Record<string, unknown> = {}) => {
    const set = windowListeners.get(type);
    if (!set) return;
    let propagationStopped = false;
    const evt = {
      type,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        propagationStopped = true;
      },
      stopImmediatePropagation() {
        propagationStopped = true;
      },
      target: { tagName: "DIV" },
      ...eventInit,
    };
    const ordered = [
      ...[...set].filter((e) => e.capture),
      ...[...set].filter((e) => !e.capture),
    ];
    for (const entry of ordered) {
      if (propagationStopped) break;
      if (typeof entry.fn === "function") {
        entry.fn(evt as unknown as Event);
      } else {
        entry.fn.handleEvent(evt as unknown as Event);
      }
    }
  };

  const windowStub = {
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storage.set(k, v);
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    },
    matchMedia: (query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" ? reducedMotion : false,
      media: query,
      addEventListener: (_: string, cb: () => void) => mediaListeners.add(cb),
      removeEventListener: (_: string, cb: () => void) => mediaListeners.delete(cb),
    }),
    addEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => add(windowListeners, type, fn, options),
    removeEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) => remove(windowListeners, type, fn, options),
    location: { href: "http://localhost/tech/evaluations/wheel" },
    history: {
      replaceState: vi.fn(),
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: (cb: FrameRequestCallback) =>
      globalThis.setTimeout(() => cb(performance.now()), 16),
    cancelAnimationFrame: (id: number) => globalThis.clearTimeout(id),
  };

  const documentStub = {
    fullscreenElement: null as unknown,
    documentElement: {
      requestFullscreen: vi.fn().mockResolvedValue(undefined),
    },
    exitFullscreen: vi.fn().mockResolvedValue(undefined),
    addEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => add(documentListeners, type, fn, options),
    removeEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) => remove(documentListeners, type, fn, options),
  };

  return {
    windowStub,
    documentStub,
    dispatchWindow,
    setReducedMotion: (next: boolean) => {
      reducedMotion = next;
      for (const cb of mediaListeners) cb();
    },
  };
}

function collectElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>>[] {
  const results: ReactElement<Record<string, unknown>>[] = [];
  const visit = (cur: ReactNode) => {
    if (!cur || typeof cur !== "object") return;
    if (Array.isArray(cur)) {
      for (const item of cur) visit(item);
      return;
    }
    if ("props" in cur && "type" in cur) {
      const el = cur as ReactElement<Record<string, unknown>>;
      if (predicate(el)) results.push(el);
      if (el.props?.children !== undefined) {
        visit(el.props.children as ReactNode);
      }
    }
  };
  visit(node);
  return results;
}

function getElementText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getElementText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return getElementText((node as ReactElement<{ children?: ReactNode }>).props?.children);
  }
  return "";
}

function findSpinButtons(tree: ReactNode, label: "Spin" | "Reveal last team" = "Spin") {
  return collectElements(
    tree,
    (el) =>
      typeof el.props?.onClick === "function" &&
      "disabled" in el.props &&
      getElementText(el.props?.children as ReactNode).includes(label),
  );
}

function makeSlot(
  slotNumber: number,
  startTime: string,
  overrides: Partial<WheelOrderRow> = {},
): WheelOrderRow {
  return {
    slotNumber,
    position: slotNumber,
    startTime,
    extraSeconds: 0,
    grantedTimeLabel: "5m",
    teamNumber: null,
    teamName: null,
    origin: "free",
    assignedAt: null,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<WheelSnapshot> = {}): WheelSnapshot {
  const slots: WheelOrderRow[] = overrides.slots ?? [
    makeSlot(1, "09:00", {
      teamNumber: 4,
      teamName: "Team Delta",
      origin: "purchase",
      assignedAt: "2026-01-01T00:00:00Z",
    }),
    makeSlot(2, "09:15"),
    makeSlot(3, "09:30"),
    makeSlot(4, "09:45"),
  ];
  return {
    slotPurchasesStatus: "closed",
    slotDrawDone: false,
    baseDurationMinutes: 5,
    totalSlotsCount: slots.length,
    remainingSlotsCount: slots.filter((s) => s.teamNumber === null).length,
    remainingTeams: [
      { teamNumber: 1, teamName: "Team Alpha" },
      { teamNumber: 2, teamName: "Team Beta" },
      { teamNumber: 3, teamName: "Team Gamma" },
    ],
    slots,
    ...overrides,
  };
}

function renderWheel(props: Parameters<typeof WheelView>[0]) {
  reactHarness.beginRender("wheel");
  const tree = WheelView(props);
  reactHarness.endRender();
  reactHarness.flushEffects();
  const html = renderToStaticMarkup(tree);
  return { tree, html };
}

function renderPopup(props: Parameters<typeof WinnerPopup>[0]) {
  reactHarness.beginRender("winner");
  const tree = WinnerPopup(props);
  reactHarness.endRender();
  reactHarness.flushEffects();
  const html = renderToStaticMarkup(tree);
  return { tree, html };
}

describe("Wheel UI & WinnerPopup", () => {
  let browser: ReturnType<typeof createBrowserEnv>;

  beforeEach(() => {
    vi.useFakeTimers();
    reactHarness.resetAll();
    wheelChannelListeners.clear();
    apiFetchMock.mockReset();
    for (const spy of Object.values(soundSpies)) spy.mockReset();
    browser = createBrowserEnv(false);
    vi.stubGlobal("window", browser.windowStub);
    vi.stubGlobal("document", browser.documentStub);
    vi.stubGlobal("requestAnimationFrame", browser.windowStub.requestAnimationFrame);
    vi.stubGlobal("cancelAnimationFrame", browser.windowStub.cancelAnimationFrame);
  });

  afterEach(() => {
    reactHarness.resetAll();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows ONLY the wheel + team names + discreet bottom controls in fullscreen mode, while normal mode shows Presentation Order", () => {
    const snapshot = makeSnapshot();

    const full = renderWheel({ initialSnapshot: snapshot, initialBigScreen: true });
    expect(full.html).toContain("Team Alpha");
    expect(full.html).toContain("Team Beta");
    expect(full.html).toContain("Team Gamma");
    expect(full.html).not.toContain("1 · Team Alpha");
    expect(full.html).not.toContain("Presentation Order");
    expect(full.html).not.toContain("Team Delta");
    expect(full.html).not.toContain("Purchased");
    expect(full.html).not.toContain("09:00");
    expect(full.html).toContain('data-testid="wheel-fullscreen-controls"');
    expect(full.html).toContain(">Spin<");
    expect(full.html).toContain(">Exit<");
    expect(full.html).toContain('aria-label="Mute wheel sound"');

    reactHarness.resetAll();
    const normal = renderWheel({ initialSnapshot: snapshot, initialBigScreen: false });
    expect(normal.html).toContain("Presentation Order");
    expect(normal.html).toContain("Team Delta");
    expect(normal.html).toContain("Purchased");
    expect(normal.html).toContain("09:00");
    expect(normal.html).toContain(">Fullscreen<");
    expect(normal.html).not.toContain('data-testid="wheel-fullscreen-controls"');
  });

  it("auto-hides fullscreen bottom controls after 3s of inactivity and shows them again on mousemove or keydown", () => {
    const initial = renderWheel({
      initialSnapshot: makeSnapshot(),
      initialBigScreen: true,
    });
    expect(initial.html).toContain('data-testid="wheel-fullscreen-controls"');
    expect(initial.html).toContain("opacity-100");

    vi.advanceTimersByTime(FULLSCREEN_CONTROLS_IDLE_MS);
    const hidden = renderWheel({
      initialSnapshot: makeSnapshot(),
      initialBigScreen: true,
    });
    expect(hidden.html).toContain("pointer-events-none opacity-0");

    browser.dispatchWindow("mousemove");
    const shownByMouse = renderWheel({
      initialSnapshot: makeSnapshot(),
      initialBigScreen: true,
    });
    expect(shownByMouse.html).toContain("opacity-100");
    expect(shownByMouse.html).not.toContain("pointer-events-none opacity-0");

    vi.advanceTimersByTime(FULLSCREEN_CONTROLS_IDLE_MS);
    renderWheel({ initialSnapshot: makeSnapshot(), initialBigScreen: true });
    browser.dispatchWindow("keydown", { key: "Shift" });
    const shownByKey = renderWheel({
      initialSnapshot: makeSnapshot(),
      initialBigScreen: true,
    });
    expect(shownByKey.html).toContain("opacity-100");
  });

  it("renders WinnerPopup with ONLY the team name and dismisses on click, Space, Enter, or Escape", () => {
    const onDismiss = vi.fn();
    const { tree, html } = renderPopup({
      teamName: "Team Alpha",
      onDismiss,
    });

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain("wheel-popup-burst");
    expect(html).toContain("wheel-letter-in");
    expect(html).toContain("Team Alpha");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Position");

    // Click dismissal
    const dialogs = collectElements(tree, (el) => el.props?.role === "dialog");
    expect(dialogs).toHaveLength(1);
    (dialogs[0].props.onClick as () => void)();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // Space / Enter / Escape capture-phase dismissal
    browser.dispatchWindow("keydown", { key: " " });
    browser.dispatchWindow("keydown", { key: "Enter" });
    browser.dispatchWindow("keydown", { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(4);
  });

  it("disables Spin while spinning and while WinnerPopup is open, then collapses segment & updates order list when popup closes", async () => {
    const initialSnapshot = makeSnapshot({
      remainingTeams: [
        { teamNumber: 1, teamName: "Team Alpha" },
        { teamNumber: 2, teamName: "Team Beta" },
      ],
      slots: [makeSlot(1, "09:00"), makeSlot(2, "09:15")],
      totalSlotsCount: 2,
      remainingSlotsCount: 2,
    });
    const afterSpinSnapshot = makeSnapshot({
      remainingTeams: [{ teamNumber: 2, teamName: "Team Beta" }],
      slots: [
        makeSlot(1, "09:00", {
          teamNumber: 1,
          teamName: "Team Alpha",
          origin: "draw",
          assignedAt: "2026-01-01T00:01:00Z",
        }),
        makeSlot(2, "09:15"),
      ],
      totalSlotsCount: 2,
      remainingSlotsCount: 1,
    });

    apiFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        team: { teamNumber: 1, teamName: "Team Alpha" },
        slot: afterSpinSnapshot.slots[0],
        remainingTeams: afterSpinSnapshot.remainingTeams,
        remainingSlots: [afterSpinSnapshot.slots[1]],
        snapshot: afterSpinSnapshot,
      }),
    });

    // Use reduced motion so spin skips multi-second RAF and tests the reveal lifecycle deterministically
    browser.setReducedMotion(true);
    const props = { initialSnapshot, initialBigScreen: false };
    const first = renderWheel(props);

    const spinButtons = findSpinButtons(first.tree);
    expect(spinButtons).toHaveLength(1);

    // Start spin and flush apiFetch().then(res => res.json()) microtasks
    (spinButtons[0].props.onClick as () => void)();
    await vi.advanceTimersByTimeAsync(0);

    // Advance 120ms reduced-motion suspense delay to open WinnerPopup
    await vi.advanceTimersByTimeAsync(120);

    // Popup is now open; order list must NOT yet contain drawn Team Alpha, and Spin button is disabled
    const duringReveal = renderWheel(props);
    expect(duringReveal.html).toContain('role="dialog"');
    expect(duringReveal.html).toContain("Team Alpha");
    expect(duringReveal.html).not.toContain("Drawn");

    const spinWhileOpen = findSpinButtons(duringReveal.tree);
    expect(spinWhileOpen.some((b) => Boolean(b.props.disabled))).toBe(true);

    // Clicking Spin again while popup is open must NOT fire another API call
    if (spinWhileOpen[0]?.props?.onClick) {
      (spinWhileOpen[0].props.onClick as () => void)();
    }
    expect(apiFetchMock).toHaveBeenCalledTimes(1);

    // Wait 4000ms + 220ms exit timer -> 1 team (Team Beta) now remains: label becomes "Reveal last team"
    await vi.advanceTimersByTimeAsync(
      WINNER_POPUP_DURATION_MS + WINNER_POPUP_EXIT_MS,
    );
    const afterClose = renderWheel(props);
    expect(afterClose.html).not.toContain('role="dialog"');
    expect(afterClose.html).toContain("Drawn");
    expect(afterClose.html).toContain("1 · Team Alpha");
    expect(afterClose.html).toContain(">Reveal last team<");
    expect(afterClose.html).not.toContain(">Spin<");
  });

  it("omits radial burst and letter stagger on WinnerPopup when reduced motion is enabled", () => {
    const { html } = renderPopup({
      teamName: "Team Beta",
      reducedMotion: true,
    });

    expect(html).toContain("Team Beta");
    expect(html).not.toContain("wheel-popup-burst");
    expect(html).not.toContain("wheel-letter-in");
  });

  it("reveals single remaining team via 'Reveal last team' with NO spin/whoosh/ticks, shows name-only popup, then shows Draw complete", async () => {
    expect(AUTO_REVEAL_LAST_TEAM).toBe(false);

    const lastSnapshot = makeSnapshot({
      remainingTeams: [{ teamNumber: 3, teamName: "Team Gamma" }],
      slots: [makeSlot(1, "09:00")],
      totalSlotsCount: 1,
      remainingSlotsCount: 1,
    });
    const finalSnapshot = makeSnapshot({
      slotDrawDone: true,
      remainingTeams: [],
      slots: [
        makeSlot(1, "09:00", {
          teamNumber: 3,
          teamName: "Team Gamma",
          origin: "draw",
          assignedAt: "2026-01-01T00:02:00Z",
        }),
      ],
      totalSlotsCount: 1,
      remainingSlotsCount: 0,
    });

    apiFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        team: { teamNumber: 3, teamName: "Team Gamma" },
        slot: finalSnapshot.slots[0],
        remainingTeams: [],
        remainingSlots: [],
        snapshot: finalSnapshot,
        lastRemaining: true,
      }),
    });

    const rafSpy = vi.fn(browser.windowStub.requestAnimationFrame);
    vi.stubGlobal("requestAnimationFrame", rafSpy);

    const props = { initialSnapshot: lastSnapshot, initialBigScreen: true };
    const start = renderWheel(props);

    expect(start.html).toContain(">Reveal last team<");
    expect(start.html).not.toContain(">Spin<");
    expect(start.html).toContain("Team Gamma");
    // Manual reveal waits for presenter action (no automatic API call on mount)
    await vi.advanceTimersByTimeAsync(200);
    expect(apiFetchMock).not.toHaveBeenCalled();

    const revealButtons = findSpinButtons(start.tree, "Reveal last team");
    expect(revealButtons).toHaveLength(1);
    (revealButtons[0].props.onClick as () => void)();
    await vi.advanceTimersByTimeAsync(0);

    // No spin animation, no whoosh, no ticks; immediate name-only popup + chime + confetti
    expect(rafSpy).not.toHaveBeenCalled();
    expect(soundSpies.playWhoosh).not.toHaveBeenCalled();
    expect(soundSpies.playTick).not.toHaveBeenCalled();
    expect(soundSpies.playChime).toHaveBeenCalledTimes(1);

    const revealed = renderWheel(props);
    expect(revealed.html).toContain('role="dialog"');
    expect(revealed.html).toContain("Team Gamma");
    expect(revealed.html).not.toContain("Position");
    expect(revealed.html).not.toContain("09:00");
    expect(revealed.html).toContain("<canvas"); // WheelConfetti active during reveal

    // Wait 4000ms + 220ms exit -> 0 teams: Draw complete + confetti
    await vi.advanceTimersByTimeAsync(
      WINNER_POPUP_DURATION_MS + WINNER_POPUP_EXIT_MS,
    );
    const completed = renderWheel(props);
    expect(completed.html).not.toContain('role="dialog"');
    expect(completed.html).toContain("Draw complete");
    expect(completed.html).toContain(">Exit<");
    expect(completed.html).toContain("<canvas"); // Final confetti active
    expect(completed.html).not.toContain("Presentation Order");
  });

  it("supports keyboard shortcut and reduced-motion fade for 'Reveal last team' leading to filled Presentation Order", async () => {
    const lastSnapshot = makeSnapshot({
      remainingTeams: [{ teamNumber: 3, teamName: "Team Gamma" }],
      slots: [
        makeSlot(1, "09:00", {
          teamNumber: 4,
          teamName: "Team Delta",
          origin: "purchase",
          assignedAt: "2026-01-01T00:00:00Z",
        }),
        makeSlot(2, "09:15"),
      ],
      totalSlotsCount: 2,
      remainingSlotsCount: 1,
    });
    const finalSnapshot = makeSnapshot({
      slotDrawDone: true,
      remainingTeams: [],
      slots: [
        makeSlot(1, "09:00", {
          teamNumber: 4,
          teamName: "Team Delta",
          origin: "purchase",
          assignedAt: "2026-01-01T00:00:00Z",
        }),
        makeSlot(2, "09:15", {
          teamNumber: 3,
          teamName: "Team Gamma",
          origin: "draw",
          assignedAt: "2026-01-01T00:02:00Z",
        }),
      ],
      totalSlotsCount: 2,
      remainingSlotsCount: 0,
    });

    apiFetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        team: { teamNumber: 3, teamName: "Team Gamma" },
        slot: finalSnapshot.slots[1],
        remainingTeams: [],
        remainingSlots: [],
        snapshot: finalSnapshot,
        lastRemaining: true,
      }),
    });

    browser.setReducedMotion(true);
    const props = { initialSnapshot: lastSnapshot, initialBigScreen: false };
    const start = renderWheel(props);
    expect(start.html).toContain(">Reveal last team<");
    expect(start.html).not.toContain(">Spin<");

    // Trigger via Space keyboard shortcut
    browser.dispatchWindow("keydown", { key: " " });
    await vi.advanceTimersByTimeAsync(0);

    expect(soundSpies.playWhoosh).not.toHaveBeenCalled();
    expect(soundSpies.playTick).not.toHaveBeenCalled();
    expect(soundSpies.playChime).toHaveBeenCalledTimes(1);

    const revealed = renderWheel(props);
    expect(revealed.html).toContain('role="dialog"');
    expect(revealed.html).toContain("Team Gamma");
    // Reduced-motion fade keeps simple popup without burst, letter stagger, or confetti canvas
    expect(revealed.html).not.toContain("wheel-popup-burst");
    expect(revealed.html).not.toContain("wheel-letter-in");
    expect(revealed.html).not.toContain("<canvas");

    await vi.advanceTimersByTimeAsync(
      WINNER_POPUP_DURATION_MS + WINNER_POPUP_EXIT_MS,
    );
    const completed = renderWheel(props);
    expect(completed.html).toContain("Order complete");
    expect(completed.html).toContain("3 · Team Gamma");
    expect(completed.html).toContain("4 · Team Delta");
    expect(completed.html).toContain("2/2");
  });

  it("subscribes to ranking_updated and evaluation_window_updated and refreshes WheelView granted time on purchase and cancellation", async () => {
    let serverGrantedLabel = "10 min + 1 min 30 s (11 min 30 s)";
    let serverExtraSeconds = 90;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () =>
          makeSnapshot({
            baseDurationMinutes: 10,
            slots: [
              makeSlot(1, "09:00", {
                teamNumber: 4,
                teamName: "Team Delta",
                origin: "purchase",
                extraSeconds: serverExtraSeconds,
                grantedTimeLabel: serverGrantedLabel,
                assignedAt: "2026-01-01T00:00:00Z",
              }),
            ],
          }),
      })),
    );

    const props = {
      initialSnapshot: makeSnapshot({
        baseDurationMinutes: 10,
        slots: [
          makeSlot(1, "09:00", {
            teamNumber: 4,
            teamName: "Team Delta",
            origin: "purchase",
            extraSeconds: 0,
            grantedTimeLabel: "10 min",
            assignedAt: "2026-01-01T00:00:00Z",
          }),
        ],
      }),
      initialBigScreen: false,
    };

    const initial = renderWheel(props);
    expect(initial.html).toContain("10 min");
    expect(wheelChannelListeners.has("ranking_updated")).toBe(true);
    expect(wheelChannelListeners.has("evaluation_window_updated")).toBe(true);

    // Purchase +1 min 30 s triggers live refresh
    for (const fn of wheelChannelListeners.get("ranking_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(renderWheel(props).html).toContain("10 min + 1 min 30 s (11 min 30 s)");

    // Cancellation reverts to +30 s live
    serverExtraSeconds = 30;
    serverGrantedLabel = "10 min + 30 s (10 min 30 s)";
    for (const fn of wheelChannelListeners.get("ranking_updated") ?? []) {
      fn();
    }
    await vi.advanceTimersByTimeAsync(0);
    const reverted = renderWheel(props);
    expect(reverted.html).toContain("10 min + 30 s (10 min 30 s)");
    expect(reverted.html).not.toContain("10 min + 1 min 30 s (11 min 30 s)");
  });
});
