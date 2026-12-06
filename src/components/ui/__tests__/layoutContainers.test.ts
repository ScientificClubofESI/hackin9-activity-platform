import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/tech/activities",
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

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => {
    const channelObj = {
      on: () => channelObj,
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
    React.createElement("button", { type: "button", className }, "Log out"),
}));

import { EvaluateView } from "@/components/evaluation/EvaluateView";
import { TechEvaluateView } from "@/components/evaluations/TechEvaluateView";
import { PublicShell } from "@/components/shells/PublicShell";
import { TeamShell } from "@/components/shells/TeamShell";
import { TechShell } from "@/components/shells/TechShell";
import { ActivitiesHubView } from "@/components/tech/ActivitiesHubView";
import { CorrectionsView } from "@/components/tech/CorrectionsView";
import { PurchasesView } from "@/components/tech/PurchasesView";
import { TransfersView } from "@/components/tech/TransfersView";
import { PageContainer, Table } from "@/components/ui";
import type { EvaluationClientConfig } from "@/lib/evaluations/validation";

const EVAL_CONFIG: EvaluationClientConfig = {
  enabled: true,
  scale: { min: 1, max: 5 },
  justification: { min_length: 10, max_length: 500 },
  oneSubmissionPerDevice: true,
};

function collectFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      collectFiles(full, acc);
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      acc.push(full);
    }
  }
  return acc;
}

function elWithChildren<P extends { children: React.ReactNode }>(
  Component: React.ComponentType<P>,
  props: Omit<P, "children">,
  children: React.ReactNode,
) {
  return React.createElement(
    Component as React.ComponentType<Omit<P, "children">>,
    props,
    children,
  );
}

describe("Layout tokens, PageContainer variants, and responsive shell alignment", () => {
  it("defines centralized layout tokens and scrollbar-gutter in src/styles/theme.css", () => {
    const themePath = path.resolve(process.cwd(), "src/styles/theme.css");
    const css = fs.readFileSync(themePath, "utf8");

    expect(css).toContain("--layout-gutter:");
    expect(css).toContain("--layout-max-width-fluid: 2560px;");
    expect(css).toContain("--layout-max-width-form: 720px;");
    expect(css).toContain("--layout-max-width-narrow: 480px;");
    expect(css).toContain("--layout-prose-max: 75ch;");
    expect(css).toContain("scrollbar-gutter: stable;");
  });

  it("renders PageContainer fluid, form, and narrow variants cleanly", () => {
    const fluidHtml = renderToStaticMarkup(
      elWithChildren(
        PageContainer,
        { variant: "fluid", as: "main" },
        React.createElement("div", null, "Fluid"),
      ),
    );
    expect(fluidHtml).toContain("<main");
    expect(fluidHtml).toContain("max-w-[var(--layout-max-width-fluid)]");
    expect(fluidHtml).toContain("px-[var(--layout-gutter)]");
    expect(fluidHtml).toContain("mx-auto");

    const formLeftHtml = renderToStaticMarkup(
      elWithChildren(
        PageContainer,
        { variant: "form", centered: false, withGutter: false },
        React.createElement("div", null, "Form"),
      ),
    );
    expect(formLeftHtml).toContain("max-w-[var(--layout-max-width-form)]");
    expect(formLeftHtml).not.toContain("mx-auto");
    expect(formLeftHtml).not.toContain("px-[var(--layout-gutter)]");

    const narrowHtml = renderToStaticMarkup(
      elWithChildren(
        PageContainer,
        { variant: "narrow", as: "section" },
        React.createElement("div", null, "Narrow"),
      ),
    );
    expect(narrowHtml).toContain("<section");
    expect(narrowHtml).toContain("max-w-[var(--layout-max-width-narrow)]");
  });

  it("aligns TechShell top bar, navigation strip, and main content on the fluid container", () => {
    const html = renderToStaticMarkup(
      elWithChildren(
        TechShell,
        {
          organizers: ["Hamza", "Lina"],
          initialOrganizer: "Hamza",
          roleLabel: "Technical Team",
        },
        React.createElement("div", null, "Tech content"),
      ),
    );

    const header = html.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    const nav = html.match(/<nav[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const mainTag = html.match(/<main[^>]*>/)?.[0] ?? "";

    expect(header).toContain("max-w-[var(--layout-max-width-fluid)]");
    expect(header).toContain("px-[var(--layout-gutter)]");
    expect(nav).toContain("max-w-[var(--layout-max-width-fluid)]");
    expect(nav).toContain("px-[var(--layout-gutter)]");
    expect(mainTag).toContain("max-w-[var(--layout-max-width-fluid)]");
    expect(mainTag).toContain("px-[var(--layout-gutter)]");
    expect(html).not.toContain("max-w-5xl");
  });

  it("uses fluid container on TeamShell and narrow/form containers on PublicShell and EvaluateView", () => {
    const teamHtml = renderToStaticMarkup(
      elWithChildren(
        TeamShell,
        { teamLabel: "Team 1 · Alpha" },
        React.createElement("div", null, "Team content"),
      ),
    );
    const teamHeader =
      teamHtml.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    const teamMain = teamHtml.match(/<main[^>]*>/)?.[0] ?? "";
    expect(teamHeader).toContain("max-w-[var(--layout-max-width-fluid)]");
    expect(teamMain).toContain("max-w-[var(--layout-max-width-fluid)]");
    expect(teamMain).toContain("px-[var(--layout-gutter)]");

    const publicHtml = renderToStaticMarkup(
      elWithChildren(
        PublicShell,
        {},
        React.createElement("div", null, "Sign in card"),
      ),
    );
    const publicHeader =
      publicHtml.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    const publicMain = publicHtml.match(/<main[^>]*>/)?.[0] ?? "";
    expect(publicHeader).toContain("max-w-[var(--layout-max-width-narrow)]");
    expect(publicMain).toContain("max-w-[var(--layout-max-width-narrow)]");

    const evalHtml = renderToStaticMarkup(
      React.createElement(EvaluateView, {
        config: EVAL_CONFIG,
      }),
    );
    const evalHeader =
      evalHtml.match(/<header[^>]*>([\s\S]*?)<\/header>/)?.[1] ?? "";
    const evalMain = evalHtml.match(/<main[^>]*>/)?.[0] ?? "";
    expect(evalHeader).toContain("max-w-[var(--layout-max-width-form)]");
    expect(evalMain).toContain("max-w-[var(--layout-max-width-form)]");
    expect(evalMain).toContain("px-[var(--layout-gutter)]");

    const techEvalHtml = renderToStaticMarkup(
      React.createElement(TechEvaluateView, {
        config: EVAL_CONFIG,
        previewState: { state: "closed" },
      }),
    );
    expect(techEvalHtml).toContain("max-w-[var(--layout-max-width-form)]");
  });

  it("renders Table with full width, sticky header, and mobile horizontal scroll wrapper", () => {
    const html = renderToStaticMarkup(
      React.createElement(Table<{ id: number; name: string }>, {
        rows: [{ id: 1, name: "Team 1" }],
        getRowKey: (r) => r.id,
        columns: [
          {
            key: "name",
            header: "Team",
            cell: (r) => r.name,
          },
        ],
      }),
    );

    expect(html).toContain("overflow-x-auto lg:overflow-x-visible");
    expect(html).toContain('<thead class="sticky top-0 z-10"');
    expect(html).toContain('<table class="w-full');
  });

  it("uses auto-fill card grids on ActivitiesHubView and lg two-column layouts on Corrections, Purchases, and Transfers", () => {
    const hubHtml = renderToStaticMarkup(
      React.createElement(ActivitiesHubView, {
        initialActivities: [
          {
            id: "checkin",
            name: "On-Time Check-in",
            sort_order: 1,
            rule_type: "member_validation",
            input_mode: "member_checklist",
            params: {},
            min_points: 0,
            max_points: 15,
            status: "open",
            screenReady: true,
            recordedCount: 0,
            totalTeams: 4,
            custom: false,
            hidden: false,
            hasRecords: false,
          },
        ],
        totalTeams: 4,
        currencyShort: "HP",
        previewOnly: true,
      }),
    );
    expect(hubHtml).toContain(
      "sm:grid-cols-[repeat(auto-fill,minmax(320px,1fr))]",
    );

    const correctionsHtml = renderToStaticMarkup(
      React.createElement(CorrectionsView, {
        teams: [{ number: 1, name: "Alpha" }],
        activities: [{ id: "checkin", name: "On-Time Check-in" }],
        currencyShort: "HP",
      }),
    );
    expect(correctionsHtml).toContain("lg:grid-cols-12");
    expect(correctionsHtml).toContain("lg:col-span-7");
    expect(correctionsHtml).toContain("lg:col-span-5");

    const purchasesHtml = renderToStaticMarkup(
      React.createElement(PurchasesView, {
        initialSnapshot: {
          slotPurchasesStatus: "open",
          timePurchasesStatus: "open",
          slotPrice: 10,
          totalSlotsCount: 1,
          assignedSlotsCount: 0,
          slotDrawDone: false,
          slots: [
            {
              number: 1,
              startTime: "10:00",
              teamNumber: null,
              teamName: null,
              origin: null,
              assignedAt: null,
            },
          ],
          tiers: [{ addedSeconds: 60, totalCost: 5 }],
          teams: [
            {
              teamNumber: 1,
              teamName: "Alpha",
              balance: 20,
              slotNumber: null,
              slotOrigin: null,
              extraSeconds: 0,
              extraTimePaid: 0,
            },
          ],
        },
        currencyShort: "HP",
        previewOnly: true,
      }),
    );
    expect(purchasesHtml).toContain("lg:grid-cols-12");
    expect(purchasesHtml).toContain("lg:col-span-5");
    expect(purchasesHtml).toContain("lg:col-span-7");

    const transfersHtml = renderToStaticMarkup(
      React.createElement(TransfersView, {
        initialSnapshot: {
          config: {
            enabled: true,
            minAmount: 1,
            digitPositions: [1, 2, 3, 4],
            requireDigitVerified: true,
          },
          teams: [
            { teamNumber: 1, teamName: "Alpha", balance: 20 },
            { teamNumber: 2, teamName: "Bravo", balance: 20 },
          ],
          transfers: [],
        },
        currencyShort: "HP",
        previewOnly: true,
      }),
    );
    expect(transfersHtml).toContain("lg:grid-cols-12");
    expect(transfersHtml).toContain("lg:col-span-5");
    expect(transfersHtml).toContain("lg:col-span-7");
  });

  it("prevents re-introducing ad-hoc page max-w-* wrapper classes outside PageContainer", () => {
    const roots = [
      path.resolve(process.cwd(), "src/app"),
      path.resolve(process.cwd(), "src/components"),
    ];
    const files = roots.flatMap((root) => collectFiles(root));

    // Only dedicated full-screen stage modals/overlays or dialog/layout primitives are exempt.
    const allowedExactMatches = new Set([
      "src/components/ui/Modal.tsx",
      "src/components/evaluations/WheelView.tsx",
      "src/components/evaluations/WinnerPopup.tsx",
      "src/components/tech/RankingView.tsx",
    ]);

    const offenders: string[] = [];
    for (const file of files) {
      const rel = path
        .relative(process.cwd(), file)
        .replace(/\\/g, "/");
      if (rel === "src/components/ui/PageContainer.tsx") continue;
      if (allowedExactMatches.has(rel)) continue;

      const content = fs.readFileSync(file, "utf8");
      const matches = content.match(
        /\bmax-w-(?:md|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl)\b/g,
      );
      if (matches && matches.length > 0) {
        offenders.push(`${rel}: ${matches.join(", ")}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
