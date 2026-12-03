import React, { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccessForm } from "@/components/access/AccessForm";
import { Select } from "@/components/ui/Select";
import { PRODUCT_NAME } from "@/lib/brand";
import { formatRoleLabel, formatTeamLabel } from "@/lib/formatters";
import { UI_TEXT } from "@/lib/i18n";

const stateSlots: unknown[] = [];
const refSlots: Array<{ current: unknown }> = [];
let stateIdx = 0;
let refIdx = 0;

const mockRouterPush = vi.fn();
const mockRouterRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockRouterPush,
    refresh: mockRouterRefresh,
  }),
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
    useEffect: () => undefined,
  };
});

type PropsNode = {
  type?: unknown;
  props?: {
    children?: unknown;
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

function resetHooks() {
  stateSlots.length = 0;
  refSlots.length = 0;
  stateIdx = 0;
  refIdx = 0;
}

describe("Access page UI, select ordering, welcome text, and Sign in button", () => {
  beforeEach(() => {
    resetHooks();
    mockRouterPush.mockReset();
    mockRouterRefresh.mockReset();
  });

  it("renders centered BrandLogo only inside the access page header with zero offset or side slots", () => {
    const html = renderToStaticMarkup(
      React.createElement(AccessForm, {
        eventName: "HackIn9",
        technicalTeamLabel: "technical team",
        codeLength: 4,
        teams: [
          { number: 2, name: "Team Bravo" },
          { number: 1, name: "Team Alpha" },
        ],
      }),
    );

    const headerMatch = html.match(/<header[^>]*>([\s\S]*?)<\/header>/);
    expect(headerMatch).not.toBeNull();
    const headerHtml = headerMatch?.[1] ?? "";

    expect(headerHtml).toContain("mx-auto");
    expect(headerHtml).toContain("max-w-lg");
    expect(headerHtml).toContain("px-[var(--space-4)]");
    expect(headerHtml).toContain("justify-center");
    expect(headerHtml).not.toContain("justify-between");
    expect(headerHtml).toContain("<img");
    expect(headerHtml).toContain("TextualLogo.svg");
    expect(headerHtml).not.toContain(`>${PRODUCT_NAME}<`);
    expect(headerHtml).not.toContain("HackIn9");
    expect(headerHtml).not.toContain("/evaluate");
    expect(headerHtml).not.toContain("Evaluation");

    const mainMatch = html.match(/<main[^>]*>/);
    expect(mainMatch?.[0]).toContain("mx-auto");
    expect(mainMatch?.[0]).toContain("max-w-lg");
    expect(mainMatch?.[0]).toContain("px-[var(--space-4)]");
  });

  it("renders motivating welcome block with eyebrow, Highlight keywords, concrete sub-headline, chips, and Sign in CTA", () => {
    const htmlCustomEvent = renderToStaticMarkup(
      React.createElement(AccessForm, {
        eventName: "SpringHack26",
        technicalTeamLabel: "technical team",
        codeLength: 4,
        teams: [{ number: 1, name: "Team Alpha" }],
      }),
    );

    const decoded = htmlCustomEvent.replace(/&#x27;/g, "'");
    expect(decoded).toContain(`SpringHack26 · ${PRODUCT_NAME}`);
    expect(decoded).toContain('<span class="text-highlight">EARN</span>');
    expect(decoded).toContain('<span class="text-highlight">CLIMB</span>');
    expect(decoded).toContain(UI_TEXT.access.welcomeBody);
    for (const kw of UI_TEXT.access.welcomeKeywords) {
      expect(decoded).toContain(kw);
    }
    expect(decoded).toContain("Sign in");

    const eyebrowPos = decoded.indexOf(`SpringHack26 · ${PRODUCT_NAME}`);
    const headlinePos = decoded.indexOf("EARN");
    const formPos = decoded.indexOf("<form");
    expect(eyebrowPos).toBeGreaterThan(-1);
    expect(headlinePos).toBeGreaterThan(eyebrowPos);
    expect(formPos).toBeGreaterThan(headlinePos);
  });

  it("sorts teams by team number first, places capitalized Technical Team last, and excludes placeholder from selectable options", () => {
    const tree = AccessForm({
      eventName: "HackIn9",
      technicalTeamLabel: "technical team",
      codeLength: 4,
      teams: [
        { number: 10, name: "Team Juliet" },
        { number: 2, name: "Team Bravo" },
        { number: 1, name: "Team Alpha" },
      ],
    }) as ReactElement;

    const selectEl = findElements(
      tree,
      (el) => el.type === Select && el.props?.label === UI_TEXT.access.roleSelectLabel,
    )[0];
    expect(selectEl).toBeDefined();
    expect(selectEl.props?.placeholder).toBe(UI_TEXT.access.roleSelectPlaceholder);

    const optionEls = findElements(selectEl.props?.children, (el) => el.type === "option");
    const optionValues = optionEls.map((opt) => opt.props?.value);
    const optionLabels = optionEls.map((opt) => String(opt.props?.children));

    expect(optionValues).toEqual(["1", "2", "10", "tech"]);
    expect(optionLabels).toEqual([
      "1 · Team Alpha",
      "2 · Team Bravo",
      "10 · Team Juliet",
      "Technical Team",
    ]);
    expect(optionLabels).not.toContain(UI_TEXT.access.roleSelectPlaceholder);

    const openSelectHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          label: UI_TEXT.access.roleSelectLabel,
          placeholder: UI_TEXT.access.roleSelectPlaceholder,
          value: "",
          initialOpen: true,
        },
        ...(optionEls as unknown as React.ReactNode[]),
      ),
    );

    const triggerMatch = openSelectHtml.match(/role="combobox"[^>]*>([\s\S]*?)<\/button>/);
    expect(triggerMatch?.[1]).toContain(UI_TEXT.access.roleSelectPlaceholder);

    const listboxMatch = openSelectHtml.match(/role="listbox"[\s\S]*$/);
    expect(listboxMatch?.[0]).not.toContain(UI_TEXT.access.roleSelectPlaceholder);
    expect(listboxMatch?.[0]).toContain("Technical Team");
  });

  it("supports searching 'tech' when >8 options exist and finds Technical Team last", () => {
    const manyTeams = Array.from({ length: 9 }, (_, i) => ({
      number: i + 1,
      name: `Squad ${i + 1}`,
    }));
    const tree = AccessForm({
      eventName: "HackIn9",
      technicalTeamLabel: "technical team",
      codeLength: 4,
      teams: manyTeams,
    }) as ReactElement;

    const selectEl = findElements(
      tree,
      (el) => el.type === Select && el.props?.label === UI_TEXT.access.roleSelectLabel,
    )[0];
    const optionEls = findElements(selectEl.props?.children, (el) => el.type === "option");

    const openHtml = renderToStaticMarkup(
      React.createElement(
        Select,
        {
          label: UI_TEXT.access.roleSelectLabel,
          placeholder: UI_TEXT.access.roleSelectPlaceholder,
          value: "",
          initialOpen: true,
        },
        ...(optionEls as unknown as React.ReactNode[]),
      ),
    );
    expect(openHtml).toContain('aria-label="Search Team or Role"');

    const matchingTech = optionEls.filter((opt) =>
      String(opt.props?.children).toLowerCase().includes("tech"),
    );
    expect(matchingTech).toHaveLength(1);
    expect(matchingTech[0].props?.value).toBe("tech");
    expect(matchingTech[0].props?.children).toBe("Technical Team");
  });

  it("renders centered text-only Sign in button without any icon and swaps to Signing in... while submitting", () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(AccessForm, {
        eventName: "HackIn9",
        technicalTeamLabel: "technical team",
        codeLength: 4,
        teams: [{ number: 1, name: "Team Alpha" }],
      }),
    );

    const submitMatch = idleHtml.match(/<button[^>]*type="submit"[^>]*>([\s\S]*?)<\/button>/);
    expect(submitMatch).not.toBeNull();
    const buttonInner = submitMatch?.[1] ?? "";
    expect(buttonInner).toContain("Sign in");
    expect(buttonInner).not.toContain("<svg");

    // Trigger submitting=true (stateSlots index 2 corresponds to `submitting` in AccessForm)
    resetHooks();
    stateSlots[0] = "1";
    stateSlots[1] = "1234";
    stateSlots[2] = true;
    const submittingHtml = renderToStaticMarkup(
      React.createElement(AccessForm, {
        eventName: "HackIn9",
        technicalTeamLabel: "technical team",
        codeLength: 4,
        teams: [{ number: 1, name: "Team Alpha" }],
      }),
    );
    expect(submittingHtml).toContain("Signing in...");
    expect(submittingHtml).toContain('aria-busy="true"');
  });

  it("formatRoleLabel formats config label and uses i18n fallback", () => {
    expect(formatRoleLabel("technical team", UI_TEXT.access.technicalTeamLabel)).toBe(
      "Technical Team",
    );
    expect(formatRoleLabel("", UI_TEXT.access.technicalTeamLabel)).toBe(
      "Technical Team",
    );
    expect(formatTeamLabel(1, "Team Alpha")).toBe("1 · Team Alpha");
  });
});
