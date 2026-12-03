import { readFileSync } from "node:fs";
import path from "node:path";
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

let mockPathname = "/team";
const mockRouterPush = vi.fn();
const mockRouterPrefetch = vi.fn();
const mockApiFetch = vi.fn();

type BroadcastHandler = () => void;
const realtimeHandlers: BroadcastHandler[] = [];

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: mockRouterPush,
    refresh: vi.fn(),
    prefetch: mockRouterPrefetch,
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

vi.mock("@/lib/api/client", () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

vi.mock("@/components/shells/LogoutButton", () => ({
  LogoutButton: () => React.createElement("button", { type: "button" }, "Logout"),
}));

vi.mock("@/components/tech/OrganizerTopBarSelect", () => ({
  OrganizerTopBarSelect: () =>
    React.createElement("div", { "data-testid": "organizer-select" }, "Hamza"),
}));

import { AccessForm } from "@/components/access/AccessForm";
import { EvaluateTopBar, EvaluateView } from "@/components/evaluation/EvaluateView";
import { EvaluationBar } from "@/components/evaluation/EvaluationBar";
import { EVAL_SENT_STORAGE_PREFIX } from "@/components/evaluation/shared";
import { PublicShell } from "@/components/shells/PublicShell";
import { TeamShell } from "@/components/shells/TeamShell";
import { TechShell } from "@/components/shells/TechShell";

const EVAL_CONFIG: EvaluationClientConfig = {
  enabled: true,
  scale: { min: 1, max: 5 },
  justification: { min_length: 10, max_length: 500 },
  oneSubmissionPerDevice: true,
};

function resetHookRuntime() {
  for (const entry of effectQueue) {
    if (typeof entry?.cleanup === "function") {
      entry.cleanup();
    }
  }
  stateSlots.length = 0;
  refSlots.length = 0;
  effectQueue.length = 0;
  realtimeHandlers.length = 0;
  stateIdx = 0;
  refIdx = 0;
  effectIdx = 0;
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
      if (typeof entry.cleanup === "function") {
        entry.cleanup();
      }
      entry.prevDeps = entry.deps;
      entry.cleanup = entry.cb();
    }
  }
}

function renderWithHooks<TProps>(
  Component: (props: TProps) => ReactElement | null,
  props: TProps,
): ReactElement | null {
  stateIdx = 0;
  refIdx = 0;
  effectIdx = 0;
  return Component(props);
}

type PropsNode = {
  type?: unknown;
  props?: {
    children?: unknown;
    onClick?: (...args: unknown[]) => unknown;
    onChange?: (e: { target: { value: string } }) => void;
    onSubmit?: (e: { preventDefault: () => void }) => void;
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

function extractText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (node && typeof node === "object") {
    const el = node as PropsNode;
    const propParts = [
      typeof el.props?.title === "string" ? el.props.title : "",
      typeof el.props?.label === "string" ? el.props.label : "",
      typeof el.props?.hint === "string" ? el.props.hint : "",
    ].join(" ");
    return `${propParts} ${extractText(el.props?.children)}`.trim();
  }
  return "";
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("Evaluation button placement, live status, and anonymous /evaluate flow", () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let storageMap: Map<string, string>;

  beforeEach(() => {
    resetHookRuntime();
    mockPathname = "/team";
    mockRouterPush.mockReset();
    mockApiFetch.mockReset();
    storageMap = new Map<string, string>();
    globalThis.window = {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
      },
      history: {
        length: 2,
        back: vi.fn(),
      },
      dispatchEvent: vi.fn(),
    } as unknown as Window & typeof globalThis;
  });

  afterEach(() => {
    resetHookRuntime();
    globalThis.window = originalWindow;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("places the Evaluation button inside TeamShell (/evaluate) and PublicShell when provided, while keeping TechShell evaluation solely in the Evaluations nav tab and omitting it on AccessForm (/)", () => {
    const TeamShellComp = TeamShell as React.ComponentType<
      Omit<React.ComponentProps<typeof TeamShell>, "children">
    >;
    const TechShellComp = TechShell as React.ComponentType<
      Omit<React.ComponentProps<typeof TechShell>, "children">
    >;
    const PublicShellComp = PublicShell as React.ComponentType<
      Omit<React.ComponentProps<typeof PublicShell>, "children">
    >;

    const teamHtml = renderToStaticMarkup(
      React.createElement(
        TeamShellComp,
        {
          teamLabel: "Team 1 — Team Alpha",
          evaluationButton: React.createElement(EvaluationBar, {
            href: "/evaluate",
            config: EVAL_CONFIG,
            previewState: { state: "closed" },
          }),
        },
        React.createElement("div", null, "Team Body"),
      ),
    );
    expect(teamHtml).toContain('href="/evaluate"');
    expect(teamHtml).toContain("Evaluation");
    expect(teamHtml).not.toContain('disabled=""');
    expect(teamHtml).not.toContain('aria-disabled="true"');

    mockPathname = "/tech/evaluations";
    const techHtml = renderToStaticMarkup(
      React.createElement(
        TechShellComp,
        {
          roleLabel: "Tech Team",
          organizers: ["Hamza"],
          initialOrganizer: "Hamza",
          evaluationEnabled: true,
          previewEvaluationState: {
            state: "open",
            team: { number: 2, name: "Team Beta" },
          },
        },
        React.createElement("div", null, "Tech Body"),
      ),
    );
    const techHeader = techHtml.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    const techNav = techHtml.match(/<nav[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(techHeader).not.toContain('href="/tech/evaluations"');
    expect(techHeader).not.toContain("Open: 2 · Team Beta");
    expect(techNav).toContain('href="/tech/evaluations"');
    expect(techNav).toContain("Evaluations");
    expect(techNav).toContain("Open: 2 · Team Beta");
    expect(techNav).toContain('aria-current="page"');

    const publicWithButton = renderToStaticMarkup(
      React.createElement(
        PublicShellComp,
        {
          evaluationButton: React.createElement(EvaluationBar, {
            href: "/evaluate",
            config: EVAL_CONFIG,
            previewState: { state: "closed" },
          }),
        },
        React.createElement("div", null, "Public Body"),
      ),
    );
    expect(publicWithButton).toContain('href="/evaluate"');

    const accessHtml = renderToStaticMarkup(
      React.createElement(AccessForm, {
        technicalTeamLabel: "Tech Team",
        codeLength: 6,
        teams: [{ number: 1, name: "Team Alpha" }],
      }),
    );
    expect(accessHtml).not.toContain('href="/evaluate"');
    expect(accessHtml).not.toContain("Open: Team");
  });

  it("updates EvaluationBar live state from /api/evaluations/current and Realtime evaluation_window_updated events", async () => {
    let windowOpen = false;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () =>
        windowOpen
          ? { state: "open", team: { number: 2, name: "Team Beta" } }
          : { state: "closed" },
    })) as unknown as typeof fetch;

    mockPathname = "/evaluate";
    let tree = renderWithHooks(EvaluationBar, {
      href: "/evaluate",
      config: EVAL_CONFIG,
    });
    expect(extractText(tree)).toContain("Evaluation");
    expect(findElements(tree, (el) => el.props?.href === "/evaluate")[0]?.props?.["aria-current"]).toBe("page");

    flushEffects();
    await flushMicrotasks();

    windowOpen = true;
    expect(realtimeHandlers.length).toBeGreaterThan(0);
    for (const handler of realtimeHandlers) handler();
    await flushMicrotasks();

    tree = renderWithHooks(EvaluationBar, {
      href: "/evaluate",
      config: EVAL_CONFIG,
    });
    const link = findElements(tree, (el) => el.props?.href === "/evaluate")[0];
    expect(extractText(tree)).toContain("Open: 2 · Team Beta");
    expect(String(link?.props?.className)).toContain("bg-[var(--color-brand-cyan)]");
    expect(link?.props?.disabled).toBeUndefined();
  });

  it("renders EmptyState alone when closed on /evaluate and switches to open form via Realtime, preserving input on failure and blocking duplicate send after success", async () => {
    let currentPayload: Record<string, unknown> = { state: "closed" };
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => currentPayload,
    })) as unknown as typeof fetch;

    // 1. Closed state -> only EmptyState title, no score/textarea form
    let tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    expect(extractText(tree)).toContain("It's not yet time to evaluate.");
    expect(findElements(tree, (el) => el.props?.role === "radiogroup")).toHaveLength(0);

    flushEffects();
    await flushMicrotasks();

    // 2. Presentation window opens via Realtime
    currentPayload = { state: "open", team: { number: 2, name: "Team Beta" } };
    for (const handler of realtimeHandlers) handler();
    await flushMicrotasks();

    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    flushEffects();
    expect(extractText(tree)).toContain("2 · Team Beta is presenting");

    // Pick score 4 and enter valid justification
    const scoreFour = findElements(
      tree,
      (el) => el.props?.role === "radio" && extractText(el) === "4",
    )[0];
    expect(scoreFour).toBeDefined();
    scoreFour?.props?.onClick?.();

    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    const textarea = findElements(
      tree,
      (el) => typeof el.props?.onChange === "function" && el.props?.dir === "auto",
    )[0];
    expect(textarea).toBeDefined();
    textarea?.props?.onChange?.({
      target: { value: "Clear architecture and very responsive demo!" },
    });

    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    expect(extractText(tree)).toContain("44 / 500 characters (min 10)");

    // 3. Failed submit preserves score + text, offers Retry, and writes nothing to localStorage
    mockApiFetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: "Temporary server glitch" }),
    });

    const form = findElements(
      tree,
      (el) => typeof el.props?.onSubmit === "function",
    )[0];
    await form?.props?.onSubmit?.({ preventDefault: vi.fn() });
    await flushMicrotasks();

    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    expect(extractText(tree)).toContain("Temporary server glitch");
    expect(extractText(tree)).toContain("Retry");
    expect(storageMap.get(`${EVAL_SENT_STORAGE_PREFIX}2`)).toBeUndefined();

    // Preserved score (4) & justification remain populated
    const retryBtn = findElements(
      tree,
      (el) => extractText(el).includes("Retry") && typeof el.props?.onClick === "function",
    )[0];
    const preservedTextarea = findElements(
      tree,
      (el) => el.props?.dir === "auto" && typeof el.props?.value === "string",
    )[0];
    expect(preservedTextarea?.props?.value).toBe(
      "Clear architecture and very responsive demo!",
    );
    const preservedScoreFour = findElements(
      tree,
      (el) => el.props?.role === "radio" && extractText(el) === "4",
    )[0];
    expect(preservedScoreFour?.props?.["aria-checked"]).toBe(true);

    // 4. Retry succeeds -> writes localStorage and closes the form for repeat prevention
    mockApiFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true }),
    });

    await retryBtn?.props?.onClick?.();
    await flushMicrotasks();

    expect(mockApiFetch).toHaveBeenCalledTimes(2);
    expect(storageMap.get(`${EVAL_SENT_STORAGE_PREFIX}2`)).toBe("1");

    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    flushEffects();
    expect(extractText(tree)).toContain(
      "Thank you! Your anonymous evaluation has been recorded.",
    );
    expect(findElements(tree, (el) => el.props?.role === "radiogroup")).toHaveLength(0);

    // 5. Closing the evaluation window resets back to EmptyState ("It's not yet time to evaluate.")
    currentPayload = { state: "closed" };
    for (const handler of realtimeHandlers) handler();
    await flushMicrotasks();

    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    flushEffects();
    expect(extractText(tree)).toContain("It's not yet time to evaluate.");
  });

  it("blocks duplicate evaluation on the same device when localStorage flag already exists", async () => {
    storageMap.set(`${EVAL_SENT_STORAGE_PREFIX}2`, "1");
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ state: "open", team: { number: 2, name: "Team Beta" } }),
    })) as unknown as typeof fetch;

    renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    flushEffects();
    await flushMicrotasks();

    let tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    flushEffects();
    tree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });

    expect(extractText(tree)).toContain(
      "You have already submitted an evaluation for 2 · Team Beta.",
    );
    expect(findElements(tree, (el) => el.props?.role === "radiogroup")).toHaveLength(0);
  });

  it("renders centered 3-zone /evaluate top bar without HackPoints/HackIn9 text and handles Back history + / fallback", () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ state: "closed" }),
    })) as unknown as typeof fetch;

    const viewTree = renderWithHooks(EvaluateView, {
      config: EVAL_CONFIG,
    });
    const topBarEl = findElements(viewTree, (el) => el.type === EvaluateTopBar)[0];
    expect(topBarEl).toBeDefined();

    // Verify rendered header HTML structure (left Back button, centered BrandLogo, right Live badge)
    const headerHtml = renderToStaticMarkup(
      React.createElement(EvaluateTopBar, {
        connectionState: "live",
        onBack: topBarEl?.props?.onBack as (() => void) | undefined,
      }),
    );
    expect(headerHtml).toContain("<header");
    expect(headerHtml).toContain("grid-cols-[1fr_auto_1fr]");
    expect(headerHtml).toContain("/brand/logos/TextualLogo.svg");
    expect(headerHtml).toContain("Back");
    expect(headerHtml).toContain("Live");
    expect(headerHtml).toContain("sr-only sm:not-sr-only");

    // Verify EvaluateTopBar JSX header tree text excludes HackPoints, HackIn9, and separator dot
    const renderedHeader = EvaluateTopBar({
      connectionState: "live",
      onBack: topBarEl?.props?.onBack as (() => void) | undefined,
    });
    const headerVisibleText = extractText(renderedHeader);
    expect(headerVisibleText).not.toContain("HackPoints");
    expect(headerVisibleText).not.toContain("HackIn9");
    expect(headerVisibleText).not.toContain("·");

    // Back must be the first focusable control in DOM order inside EvaluateView
    const fullHtml = renderToStaticMarkup(
      React.createElement(EvaluateView, {
        config: EVAL_CONFIG,
      }),
    );
    const firstFocusableMatch = fullHtml.match(/<(button|a)\b[^>]*>/);
    expect(firstFocusableMatch).not.toBeNull();
    expect(firstFocusableMatch?.[0]).toContain('aria-label="Back"');

    // Back uses history.back() when browser history exists, else pushes "/"
    const backBtn = findElements(
      renderedHeader,
      (el) => el.props?.["aria-label"] === "Back" && typeof el.props?.onClick === "function",
    )[0];
    expect(backBtn).toBeDefined();

    backBtn?.props?.onClick?.();
    expect(window.history.back).toHaveBeenCalledTimes(1);
    expect(mockRouterPush).not.toHaveBeenCalled();

    Object.defineProperty(window.history, "length", { value: 1, configurable: true });
    backBtn?.props?.onClick?.();
    expect(mockRouterPush).toHaveBeenCalledWith("/");
  });

  it("never reads cookies, headers, session helpers, or TeamShell/TechShell in evaluation entry points", () => {
    const filesToCheck = [
      "src/app/evaluate/page.tsx",
      "src/components/evaluation/EvaluateView.tsx",
      "src/components/evaluation/EvaluationBar.tsx",
      "src/components/evaluation/shared.ts",
    ];
    const forbiddenTokens = [
      "next/headers",
      "document.cookie",
      "cookies(",
      "headers(",
      "getSession",
      "requireTeamSession",
      "requireTechSession",
      "TeamShell",
      "TechShell",
    ];

    for (const relPath of filesToCheck) {
      const raw = readFileSync(path.resolve(process.cwd(), relPath), "utf8");
      const codeOnly = raw
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      for (const token of forbiddenTokens) {
        expect(codeOnly).not.toContain(token);
      }
    }
  });
});
