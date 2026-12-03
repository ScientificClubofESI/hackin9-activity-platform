import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

let mockPathname = "/tech/activities";
type BroadcastHandler = () => void;
const realtimeHandlers: BroadcastHandler[] = [];

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useId: () => "header-menu-panel",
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
    useRef: (initial: unknown) => {
      const idx = refIdx++;
      if (!refSlots[idx]) {
        refSlots[idx] = { current: initial };
      }
      return refSlots[idx];
    },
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

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => {
    const channelObj = {
      on: (
        _eventType: string,
        _filter: { event?: string },
        handler: BroadcastHandler,
      ) => {
        realtimeHandlers.push(handler);
        return channelObj;
      },
      subscribe: () => channelObj,
    };
    return {
      channel: () => channelObj,
      removeChannel: vi.fn(),
    };
  },
}));

vi.mock("@/components/shells/LogoutButton", () => ({
  LogoutButton: ({ className = "" }: { className?: string }) =>
    React.createElement(
      "button",
      { type: "button", className },
      "Log out",
    ),
}));

import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { HeaderMenu } from "@/components/shells/HeaderMenu";
import { TeamShell } from "@/components/shells/TeamShell";
import { TechNav, TechShell } from "@/components/shells/TechShell";
import { PRODUCT_NAME } from "@/lib/brand";

const EVAL_CONFIG: EvaluationClientConfig = {
  enabled: true,
  scale: { min: 1, max: 5 },
  justification: { min_length: 10, max_length: 500 },
  oneSubmissionPerDevice: true,
};

function resetHooks() {
  for (const entry of effectQueue) {
    if (typeof entry?.cleanup === "function") entry.cleanup();
  }
  stateSlots.length = 0;
  refSlots.length = 0;
  effectQueue.length = 0;
  realtimeHandlers.length = 0;
  stateIdx = 0;
  refIdx = 0;
  effectIdx = 0;
}

function extractText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (node && typeof node === "object") {
    const el = node as PropsNode;
    return extractText(el.props?.children);
  }
  return "";
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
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
      entry.prevDeps = entry.deps;
      entry.cleanup = entry.cb();
    }
  }
}

type PropsNode = {
  type?: unknown;
  props?: {
    children?: unknown;
    onClick?: (...args: unknown[]) => unknown;
    onKeyDown?: (...args: unknown[]) => unknown;
    [key: string]: unknown;
  };
};

function findElements(
  node: unknown,
  predicate: (el: PropsNode) => boolean,
  acc: PropsNode[] = [],
): PropsNode[] {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) findElements(item, predicate, acc);
    return acc;
  }
  const el = node as PropsNode;
  if (predicate(el)) acc.push(el);
  if (el.props?.children !== undefined) {
    findElements(el.props.children, predicate, acc);
  }
  return acc;
}

describe("Simplified TeamShell & TechShell top bars and responsive HeaderMenu", () => {
  const originalDocument = globalThis.document;
  const originalFetch = globalThis.fetch;
  let listeners: Map<string, Array<(event: unknown) => void>>;

  beforeEach(() => {
    resetHooks();
    mockPathname = "/tech/activities";
    listeners = new Map();
    globalThis.document = {
      addEventListener: (type: string, cb: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(cb);
        listeners.set(type, list);
      },
      removeEventListener: (type: string, cb: (event: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        listeners.set(
          type,
          list.filter((item) => item !== cb),
        );
      },
    } as unknown as Document;
  });

  afterEach(() => {
    resetHooks();
    globalThis.document = originalDocument;
    globalThis.fetch = originalFetch;
  });

  it("renders TeamShell with /team logo link, quiet team badge, Evaluation button, Log out, and no product/event text", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        TeamShell as React.ComponentType<
          Omit<React.ComponentProps<typeof TeamShell>, "children">
        >,
        {
          eventName: "HackIn9",
          teamLabel: "1 · Team Alpha",
          evaluationButton: React.createElement(EvaluationBar, {
            href: "/evaluate",
            config: EVAL_CONFIG,
            previewState: { state: "closed" },
          }),
        },
        React.createElement("div", null, "Dashboard content"),
      ),
    );

    const headerHtml = html.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    expect(headerHtml).toContain('href="/team"');
    expect(headerHtml).toContain(`aria-label="${PRODUCT_NAME} home"`);
    expect(headerHtml).toContain("TextualLogo.svg");
    expect(headerHtml).toContain("1 · Team Alpha");
    expect(headerHtml).toContain('href="/evaluate"');
    expect(headerHtml).toContain("Log out");
    expect(headerHtml).not.toContain(`>${PRODUCT_NAME}`);
    expect(headerHtml).not.toContain("HackIn9");
    expect(headerHtml).not.toContain("Organizer");
  });

  it("renders TechShell with /tech/activities logo link, capitalized Technical Team badge, Organizer select, Log out, no top-bar Evaluation button, and scrollable nav", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        TechShell as React.ComponentType<
          Omit<React.ComponentProps<typeof TechShell>, "children">
        >,
        {
          roleLabel: "technical team",
          organizers: ["Hamza", "Dalila"],
          initialOrganizer: "Hamza",
          evaluationEnabled: true,
          previewEvaluationState: {
            state: "open",
            team: { number: 2, name: "Team Beta" },
          },
        },
        React.createElement("div", null, "Activities content"),
      ),
    );

    const headerHtml = html.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    expect(headerHtml).toContain('href="/tech/activities"');
    expect(headerHtml).toContain(`aria-label="${PRODUCT_NAME} home"`);
    expect(headerHtml).toContain("Technical Team");
    expect(headerHtml).toContain("Organizer");
    expect(headerHtml).toContain("Hamza");
    expect(headerHtml).toContain("Log out");
    expect(headerHtml).not.toContain('href="/tech/evaluations"');
    expect(headerHtml).not.toContain("Evaluation");
    expect(headerHtml).not.toContain("Open: 2 · Team Beta");
    expect(headerHtml).not.toContain(`>${PRODUCT_NAME}`);
    expect(headerHtml).not.toContain("HackIn9");

    const navHtml = html.match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(navHtml).toContain("overflow-x-auto");
    expect(navHtml).toContain("scrollbar-thin");
    expect(navHtml).toContain("Activities");
    expect(navHtml).toContain('href="/tech/evaluations"');
    expect(navHtml).toContain("Evaluations");
    expect(navHtml).toContain("Open: 2 · Team Beta");
    expect(navHtml).toContain("Corrections");
  });

  it("updates TechNav Evaluations tab live from /api/evaluations/current and Realtime events, returning to plain label when closed", async () => {
    let windowOpen = false;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () =>
        windowOpen
          ? { state: "open", team: { number: 2, name: "Team Beta" } }
          : { state: "closed" },
    })) as unknown as typeof fetch;

    const renderNav = () => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      return TechNav({ evaluationEnabled: true }) as ReactElement;
    };

    let tree = renderNav();
    let evalTab = findElements(
      tree,
      (el) => el.props?.href === "/tech/evaluations",
    )[0];
    expect(evalTab).toBeDefined();
    expect(evalTab.props?.disabled).toBeUndefined();
    expect(evalTab.props?.["aria-disabled"]).toBeUndefined();
    expect(extractText(evalTab)).toBe("Evaluations");

    flushEffects();
    await flushMicrotasks();

    // Window opens via Realtime evaluation_window_updated
    windowOpen = true;
    for (const cb of realtimeHandlers) cb();
    await flushMicrotasks();

    mockPathname = "/tech/evaluations";
    tree = renderNav();
    evalTab = findElements(
      tree,
      (el) => el.props?.href === "/tech/evaluations",
    )[0];
    expect(evalTab.props?.["aria-current"]).toBe("page");
    expect(extractText(evalTab)).toContain("Evaluations");
    expect(extractText(evalTab)).toContain("Open: 2 · Team Beta");

    // Window closes again -> returns to plain "Evaluations"
    windowOpen = false;
    for (const cb of realtimeHandlers) cb();
    await flushMicrotasks();

    tree = renderNav();
    evalTab = findElements(
      tree,
      (el) => el.props?.href === "/tech/evaluations",
    )[0];
    expect(extractText(evalTab)).toBe("Evaluations");
  });

  it("opens and closes HeaderMenu on trigger click, outside pointerdown, and Escape key", () => {
    const insideNode = { id: "inside" };
    const outsideNode = { id: "outside" };
    const focusSpy = vi.fn();

    const renderMenu = () => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      const tree = HeaderMenu({
        ariaLabel: "Organizer and account menu",
        triggerLabel: "Hamza",
        children: React.createElement("div", null, "Menu Body"),
      }) as ReactElement;
      flushEffects();
      return tree;
    };

    let tree = renderMenu();
    const toggleBtn = findElements(
      tree,
      (el) => el.props?.["aria-label"] === "Organizer and account menu" && el.props?.["aria-haspopup"] === "true",
    )[0];
    expect(toggleBtn.props?.["aria-expanded"]).toBe(false);
    expect(findElements(tree, (el) => el.props?.role === "region")).toHaveLength(0);

    // 1. Open on click
    toggleBtn.props?.onClick?.();
    tree = renderMenu();
    expect(findElements(tree, (el) => el.props?.role === "region")).toHaveLength(1);

    // Wire containerRef & triggerRef
    refSlots[0].current = {
      contains: (target: unknown) => target === insideNode,
      querySelector: () => null,
    };
    refSlots[1].current = { focus: focusSpy };

    // 2. Clicking inside container does NOT close menu
    for (const cb of listeners.get("pointerdown") ?? []) {
      cb({ target: insideNode });
    }
    tree = renderMenu();
    expect(findElements(tree, (el) => el.props?.role === "region")).toHaveLength(1);

    // 3. Clicking outside closes menu
    for (const cb of listeners.get("pointerdown") ?? []) {
      cb({ target: outsideNode });
    }
    tree = renderMenu();
    expect(findElements(tree, (el) => el.props?.role === "region")).toHaveLength(0);

    // Re-open, then close with Escape and confirm trigger regains focus
    const reopenedToggle = findElements(
      tree,
      (el) => el.props?.["aria-haspopup"] === "true",
    )[0];
    reopenedToggle.props?.onClick?.();
    tree = renderMenu();
    expect(findElements(tree, (el) => el.props?.role === "region")).toHaveLength(1);

    refSlots[0].current = {
      contains: (target: unknown) => target === insideNode,
      querySelector: () => null,
    };
    refSlots[1].current = { focus: focusSpy };

    for (const cb of listeners.get("keydown") ?? []) {
      cb({ key: "Escape" });
    }
    tree = renderMenu();
    expect(findElements(tree, (el) => el.props?.role === "region")).toHaveLength(0);
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });
});
