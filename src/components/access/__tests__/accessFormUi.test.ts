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

describe("Minimal Access page UI, centered logo, select ordering, and Sign in button", () => {
  beforeEach(() => {
    resetHooks();
    mockRouterPush.mockReset();
    mockRouterRefresh.mockReset();
  });

  it("renders centered BrandLogo only inside the access header on the same narrow PageContainer axis as the card", () => {
    const html = renderToStaticMarkup(
      React.createElement(AccessForm, {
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
    expect(headerHtml).toContain("max-w-[var(--layout-max-width-narrow)]");
    expect(headerHtml).toContain("px-[var(--layout-gutter)]");
    expect(headerHtml).toContain("justify-center");
    expect(headerHtml).not.toContain("justify-between");
    expect(headerHtml).toContain("<img");
    expect(headerHtml).toContain("TextualLogo.svg");
    expect(headerHtml).not.toContain(`>${PRODUCT_NAME}<`);
    expect(headerHtml).not.toContain("/evaluate");
    expect(headerHtml).not.toContain("Evaluation");

    const mainMatch = html.match(/<main[^>]*>/);
    expect(mainMatch?.[0]).toContain("mx-auto");
    expect(mainMatch?.[0]).toContain("max-w-[var(--layout-max-width-narrow)]");
    expect(mainMatch?.[0]).toContain("flex-1");
    expect(mainMatch?.[0]).toContain("flex-col");
    expect(mainMatch?.[0]).toContain("justify-center");
    expect(mainMatch?.[0]).toContain("px-[var(--layout-gutter)]");
  });

  it("renders only the logo, select, code input, Sign in CTA, and sr-only h1 with zero visible headings or paragraphs", () => {
    const html = renderToStaticMarkup(
      React.createElement(AccessForm, {
        technicalTeamLabel: "technical team",
        codeLength: 4,
        teams: [{ number: 1, name: "Team Alpha" }],
      }),
    );

    expect(html).toContain(`<h1 class="sr-only">${PRODUCT_NAME} access</h1>`);
    expect(html).toContain(`<form aria-label="${PRODUCT_NAME} access"`);
    expect(html).toContain(UI_TEXT.access.roleSelectLabel);
    expect(html).toContain(UI_TEXT.access.codeLabel);
    expect(html).toContain(UI_TEXT.access.submitButton);

    // No extra visible headings (<h1..h6>) or <p> paragraphs anywhere on idle access page
    expect(html.match(/<h[1-6]/g)).toHaveLength(1);
    expect(html).not.toMatch(/<h[2-6]/);
    expect(html).not.toMatch(/<p[\s>]/);
  });

  it("sorts teams by team number first, places capitalized Technical Team last, and excludes placeholder from selectable options", () => {
    const tree = AccessForm({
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

  it("uses alphanumeric password input for Technical Team while keeping participant 4-digit numeric input unchanged", () => {
    // When target === "tech" (stateSlots[0]), renders unrestricted alphanumeric/special password field
    resetHooks();
    stateSlots[0] = "tech";
    stateSlots[1] = "";
    const techTree = AccessForm({
      technicalTeamLabel: "technical team",
      codeLength: 4,
      teams: [{ number: 1, name: "Team Alpha" }],
    }) as ReactElement;

    const techInput = findElements(
      techTree,
      (el) => el.props?.type === "password",
    )[0];
    expect(techInput.props?.label).toBe(UI_TEXT.access.techPasswordLabel);
    expect(techInput.props?.inputMode).toBe("text");
    expect(techInput.props?.maxLength).toBe(72);

    (techInput.props?.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "TechPass#2026!" },
    });
    expect(stateSlots[1]).toBe("TechPass#2026!");

    // When target === "1" (participant), preserves exact 4-digit numeric code rule
    resetHooks();
    stateSlots[0] = "1";
    stateSlots[1] = "";
    const teamTree = AccessForm({
      technicalTeamLabel: "technical team",
      codeLength: 4,
      teams: [{ number: 1, name: "Team Alpha" }],
    }) as ReactElement;

    const teamInput = findElements(
      teamTree,
      (el) => el.props?.type === "password",
    )[0];
    expect(teamInput.props?.label).toBe(UI_TEXT.access.codeLabel);
    expect(teamInput.props?.inputMode).toBe("numeric");
    expect(teamInput.props?.maxLength).toBe(4);

    (teamInput.props?.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "12ab3456" },
    });
    expect(stateSlots[1]).toBe("1234");
  });
});
