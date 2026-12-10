import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfigFromFile } from "@/lib/config/parse";
import { getConfiguredTeamCount } from "@/lib/config/schema";
import type { CounterSnapshot } from "@/lib/activities/counterState";

const ELEVEN_TEAMS = Array.from({ length: 11 }, (_, idx) => ({
  number: idx + 1,
  name: `Team ${idx + 1}`,
}));

describe("11-team end-to-end configuration & UI verification", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("local config.json (when present) configures 11 teams, 11 slots, 80 HP Secret Card max, and 164 expected_max_total", () => {
    const configPath = path.resolve(process.cwd(), "config.json");
    if (!fs.existsSync(configPath)) {
      return;
    }

    const cfg = loadConfigFromFile(configPath);
    expect(getConfiguredTeamCount(cfg)).toBe(11);
    expect(cfg.teams.map((t) => t.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
    expect(cfg.offers.presentation_slot.slots).toHaveLength(11);

    const secretCard = cfg.activities.find(
      (a) => a.id === "secret_card_deduction",
    );
    expect(secretCard?.max_points).toBe(80);
    expect(cfg.scoring.expected_max_total).toBe(164);
  });

  it("renders AccessForm team picker and RankingView leaderboard cleanly for 11 teams", async () => {
    vi.doMock("next/navigation", () => ({
      useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    }));
    vi.doMock("next/link", () => ({
      default: ({
        children,
        href,
        ...props
      }: {
        children: React.ReactNode;
        href: string;
      }) => React.createElement("a", { href, ...props }, children),
    }));
    vi.doMock("@/components/tech/OrganizerContext", () => ({
      useOrganizer: () => ({
        organizer: "organizer1",
        setOrganizer: vi.fn(),
        organizers: ["organizer1"],
      }),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      sharedRealtimeHub: {
        getState: () => "connected",
        subscribe: () => () => undefined,
      },
      useRealtimeChannel: () => ({ isConnected: true }),
    }));

    const seenAccessOptions: number[] = [];
    vi.doMock("@/components/ui", async () => {
      const actual =
        await vi.importActual<typeof import("@/components/ui")>(
          "@/components/ui",
        );
      return {
        ...actual,
        Select: (props: React.ComponentProps<typeof actual.Select>) => {
          if (props.placeholder === "Choose a team or role...") {
            const count = props.options
              ? props.options.length
              : React.Children.toArray(props.children).length;
            seenAccessOptions.push(count);
          }
          return React.createElement(actual.Select, props);
        },
      };
    });

    const { AccessForm } = await import("@/components/access/AccessForm");
    const accessHtml = renderToStaticMarkup(
      React.createElement(AccessForm, {
        technicalTeamLabel: "Technical Team",
        codeLength: 4,
        teams: ELEVEN_TEAMS,
      }),
    );
    expect(accessHtml).toContain("Team or Role");
    expect(accessHtml).toContain("Choose a team or role...");
    expect(seenAccessOptions).toEqual([12]); // 11 teams + Technical Team

    const { RankingView } = await import("@/components/tech/RankingView");
    const standings = ELEVEN_TEAMS.map((t, i) => ({
      teamNumber: t.number,
      name: t.name,
      total: (11 - i) * 10,
      rank: i + 1,
      activeMovements: 1,
    }));
    const rankingData = {
      eventName: "HackIn9",
      expectedMaxTotal: 164,
      labels: { currency_short: "HP", team: "team" },
      standings,
    };

    const rankingHtml = renderToStaticMarkup(
      React.createElement(RankingView, { initialData: rankingData }),
    );
    for (const t of ELEVEN_TEAMS) {
      expect(rankingHtml).toContain(`Team ${t.number}`);
    }
    expect(rankingHtml).toContain("Theoretical max: 164 HP");

    const bigScreenHtml = renderToStaticMarkup(
      React.createElement(RankingView, {
        initialData: rankingData,
        initialBigScreen: true,
      }),
    );
    expect(bigScreenHtml).toContain("md:grid-cols-2");
    expect(bigScreenHtml).toContain("Team 11");
  });

  it("gives each team 10 target team options and max 40 digits on Secret Card Deduction", async () => {
    vi.doMock("next/link", () => ({
      default: ({
        children,
        href,
        ...props
      }: {
        children: React.ReactNode;
        href: string;
      }) => React.createElement("a", { href, ...props }, children),
    }));
    vi.doMock("@/components/tech/OrganizerContext", () => ({
      useOrganizer: () => ({
        organizer: "organizer1",
        setOrganizer: vi.fn(),
        organizers: ["organizer1"],
      }),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => ({ isConnected: true }),
    }));

    const params = {
      points_per_unit: 2,
      unit_label: "correct digit",
      max_units: 4,
      cap_scope: "per_target" as const,
      cap_points: 8,
      floor_points: 0,
    };

    const snapshot: CounterSnapshot = {
      activity: {
        id: "secret_card_deduction",
        name: "Secret Card Deduction",
        rule_type: "capped_counter",
        params,
        min_points: 0,
        max_points: 80,
        status: "open",
        finished_at: null,
      },
      teams: ELEVEN_TEAMS,
      earnedCeiling: 100,
      rows: ELEVEN_TEAMS.map((t) => ({
        teamNumber: t.number,
        teamName: t.name,
        targets: {},
        legacyCount: 0,
        perTarget: [],
        totalDigits: 0,
        points: 0,
        computedPoints: 0,
        rawPoints: 0,
        activityCapped: false,
        ceilingCapped: false,
        ceilingReached: false,
        totalHp: 0,
        earnedActivityHp: 0,
      })),
    };

    // Inspect Select options received by CounterTable for Team 1 when opened
    const seenOptionCounts: number[] = [];
    vi.doMock("@/components/ui", async () => {
      const actual =
        await vi.importActual<typeof import("@/components/ui")>(
          "@/components/ui",
        );
      return {
        ...actual,
        Select: (props: React.ComponentProps<typeof actual.Select>) => {
          if (props.placeholder === "Select target team...") {
            seenOptionCounts.push(
              props.options
                ? props.options.length
                : React.Children.toArray(props.children).length,
            );
          }
          return React.createElement(actual.Select, props);
        },
      };
    });

    const { CounterTable } = await import("@/components/activity/CounterTable");
    const html = renderToStaticMarkup(
      React.createElement(CounterTable, {
        initialSnapshot: snapshot,
        currencyShort: "HP",
        previewOnly: true,
      }),
    );

    expect(html).toContain("0–80 HP");
    expect(html).toContain("max 40 digits across 10 target teams");
    expect(seenOptionCounts.length).toBeGreaterThan(0);
    expect(seenOptionCounts.every((count) => count === 10)).toBe(true);
  });
});
