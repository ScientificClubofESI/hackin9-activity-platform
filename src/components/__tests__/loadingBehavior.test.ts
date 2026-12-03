import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stateSlots: unknown[] = [];
const refSlots: Array<{ current: unknown }> = [];
const effectQueue: Array<{ deps?: unknown[]; cb: () => void | (() => void); prevDeps?: unknown[] }> = [];
let stateIdx = 0;
let refIdx = 0;
let effectIdx = 0;

const mockRouterPush = vi.fn();
const mockRouterRefresh = vi.fn();
const mockStartNavProgress = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockRouterPush,
    refresh: mockRouterRefresh,
  }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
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
    useLayoutEffect: () => undefined,
    useEffect: (cb: () => void | (() => void), deps?: unknown[]) => {
      const idx = effectIdx++;
      effectQueue[idx] = {
        cb,
        deps,
        prevDeps: effectQueue[idx]?.prevDeps,
      };
    },
  };
});

vi.mock("@/components/shells", () => ({
  PublicShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "public-shell" }, children),
}));

vi.mock("@/components/ui", async () => {
  const actual = await vi.importActual<typeof import("@/components/ui")>(
    "@/components/ui",
  );
  return {
    ...actual,
    startNavigationProgress: () => mockStartNavProgress(),
  };
});

function resetHookRuntime() {
  stateSlots.length = 0;
  refSlots.length = 0;
  effectQueue.length = 0;
  stateIdx = 0;
  refIdx = 0;
  effectIdx = 0;
}

function flushEffects() {
  for (const entry of effectQueue) {
    if (!entry) continue;
    const changed =
      !entry.deps ||
      !entry.prevDeps ||
      entry.deps.some((d, i) => !Object.is(d, entry.prevDeps?.[i]));
    if (changed) {
      entry.prevDeps = entry.deps;
      entry.cb();
    }
  }
}

function findElements(
  node: React.ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): Array<ReactElement<Record<string, unknown>>> {
  const found: Array<ReactElement<Record<string, unknown>>> = [];
  if (!node || typeof node !== "object") return found;
  if (Array.isArray(node)) {
    for (const item of node) found.push(...findElements(item, predicate));
    return found;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (predicate(el)) found.push(el);
  if (el.props && "children" in el.props) {
    found.push(...findElements(el.props.children as React.ReactNode, predicate));
  }
  return found;
}

describe("Button loading behavior", () => {
  beforeEach(() => {
    resetHookRuntime();
  });

  it("renders Spinner before label, sets aria-busy/aria-disabled, keeps full visibility, and supports reduced-motion static fallback", async () => {
    const { Button } = await import("@/components/ui/Button");
    const Btn = Button as React.ComponentType<
      Omit<React.ComponentProps<typeof Button>, "children">
    >;

    const loadingHtml = renderToStaticMarkup(
      React.createElement(
        Btn,
        {
          variant: "primary",
          loading: true,
          loadingText: "Signing in...",
          disabled: true,
        },
        "Sign in",
      ),
    );

    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain('aria-disabled="true"');
    expect(loadingHtml).not.toMatch(/\sdisabled(?:=|\s|>)/);
    expect(loadingHtml).not.toContain("opacity-50");
    expect(loadingHtml).toContain("cursor-wait");
    expect(loadingHtml).toContain('role="status"');
    expect(loadingHtml).toContain("motion-safe:animate-spin");
    expect(loadingHtml).toContain("motion-reduce:inline");
    expect(loadingHtml).toContain("...");
    expect(loadingHtml.indexOf('role="status"')).toBeLessThan(
      loadingHtml.indexOf("Signing in..."),
    );

    const disabledHtml = renderToStaticMarkup(
      React.createElement(
        Btn,
        {
          variant: "secondary",
          disabled: true,
        },
        "Disabled",
      ),
    );
    expect(disabledHtml).toContain("disabled");
    expect(disabledHtml).toContain("opacity-50");
    expect(disabledHtml).not.toContain("aria-busy");
  });

  it("blocks clicks and Enter/Space keyboard activation while loading", async () => {
    const { Button } = await import("@/components/ui/Button");

    const onClick = vi.fn();
    const onKeyDown = vi.fn();

    const loadingEl = Button({
      type: "submit",
      loading: true,
      loadingText: "Signing in...",
      onClick,
      onKeyDown,
      children: "Sign in",
    }) as ReactElement<Record<string, unknown>>;

    expect(loadingEl.props.type).toBe("button");
    expect(loadingEl.props["aria-busy"]).toBe("true");
    expect(loadingEl.props["aria-disabled"]).toBe("true");

    const clickPrevent = vi.fn();
    const clickStop = vi.fn();
    (loadingEl.props.onClick as (e: unknown) => void)({
      preventDefault: clickPrevent,
      stopPropagation: clickStop,
    });
    expect(onClick).not.toHaveBeenCalled();
    expect(clickPrevent).toHaveBeenCalled();

    const keyPrevent = vi.fn();
    const keyStop = vi.fn();
    (loadingEl.props.onKeyDown as (e: unknown) => void)({
      key: "Enter",
      preventDefault: keyPrevent,
      stopPropagation: keyStop,
    });
    (loadingEl.props.onKeyDown as (e: unknown) => void)({
      key: " ",
      preventDefault: keyPrevent,
      stopPropagation: keyStop,
    });
    expect(onKeyDown).not.toHaveBeenCalled();
    expect(keyPrevent).toHaveBeenCalledTimes(2);
  });
});

describe("AccessForm loading state & error handling", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetHookRuntime();
    mockRouterPush.mockReset();
    mockRouterRefresh.mockReset();
    mockStartNavProgress.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function renderAccess() {
    const { AccessForm } = await import("@/components/access/AccessForm");
    const render = () => {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      const tree = AccessForm({
        eventName: "HackIn9",
        technicalTeamLabel: "Tech Team",
        codeLength: 4,
        teams: [{ number: 1, name: "Alpha" }],
      });
      flushEffects();
      return tree;
    };
    return render;
  }

  it("shows loading while submitting, blocks double submits, resets and focuses code on error while keeping selected team", async () => {
    let resolveFetch!: (res: { ok: boolean; json: () => Promise<unknown> }) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<{ ok: boolean; json: () => Promise<unknown> }>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const render = await renderAccess();
    let tree = render();

    // Select team "1" and enter code "0000"
    const selectEl = findElements(tree, (el) => String(el.props.label) === "Team or Role")[0];
    const inputEl = findElements(tree, (el) => String(el.props.label) === "4-digit access code")[0];
    (selectEl.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "1" },
    });
    (inputEl.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "0000" },
    });

    tree = render();
    const formEl = findElements(tree, (el) => el.type === "form")[0];

    // Attach mock focus spy on code input ref
    const focusSpy = vi.fn();
    refSlots[0].current = { focus: focusSpy };

    const submitPromise = (
      formEl.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>
    )({ preventDefault: vi.fn() });

    // Re-render while request is in flight
    tree = render();
    expect(
      findElements(tree, (el) => String(el.props.label) === "Team or Role")[0].props
        .disabled,
    ).toBe(true);
    expect(
      findElements(tree, (el) => String(el.props.label) === "4-digit access code")[0]
        .props.disabled,
    ).toBe(true);
    const submitBtnDuring = findElements(
      tree,
      (el) => el.props.loadingText === "Signing in...",
    )[0];
    expect(submitBtnDuring.props.loading).toBe(true);

    // Double submit while loading is ignored
    const formWhileLoading = findElements(tree, (el) => el.type === "form")[0];
    await (
      formWhileLoading.props.onSubmit as (e: {
        preventDefault: () => void;
      }) => Promise<void>
    )({ preventDefault: vi.fn() });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Complete with error response
    resolveFetch({
      ok: false,
      json: async () => ({ error: "Invalid access code. Please check your code and try again." }),
    });
    await submitPromise;

    tree = render();
    expect(
      findElements(tree, (el) => String(el.props.label) === "Team or Role")[0].props
        .value,
    ).toBe("1");
    expect(
      findElements(tree, (el) => String(el.props.label) === "Team or Role")[0].props
        .disabled,
    ).toBe(false);
    expect(
      findElements(tree, (el) => String(el.props.label) === "4-digit access code")[0]
        .props.value,
    ).toBe("");
    expect(
      findElements(tree, (el) => String(el.props.label) === "4-digit access code")[0]
        .props.disabled,
    ).toBe(false);
    expect(
      findElements(tree, (el) => el.props.variant === "error")[0].props.children,
    ).toContain("Invalid access code");
    expect(
      findElements(tree, (el) => el.props.loadingText === "Signing in...")[0].props
        .loading,
    ).toBe(false);
    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps loading state active after successful login until next route mounts", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ role: "team", teamNumber: 1 }),
    })) as unknown as typeof fetch;

    const render = await renderAccess();
    let tree = render();

    const selectEl = findElements(tree, (el) => String(el.props.label) === "Team or Role")[0];
    const inputEl = findElements(tree, (el) => String(el.props.label) === "4-digit access code")[0];
    (selectEl.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "1" },
    });
    (inputEl.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "1234" },
    });

    tree = render();
    const formEl = findElements(tree, (el) => el.type === "form")[0];
    await (
      formEl.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>
    )({ preventDefault: vi.fn() });

    tree = render();
    const submitBtnAfter = findElements(
      tree,
      (el) => el.props.loadingText === "Signing in...",
    )[0];

    expect(mockStartNavProgress).toHaveBeenCalledTimes(1);
    expect(mockRouterPush).toHaveBeenCalledWith("/team");
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);
    expect(submitBtnAfter.props.loading).toBe(true);
    expect(
      findElements(tree, (el) => String(el.props.label) === "Team or Role")[0].props
        .disabled,
    ).toBe(true);
  });
});
