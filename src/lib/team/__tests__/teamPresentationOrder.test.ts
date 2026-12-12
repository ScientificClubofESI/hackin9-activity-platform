import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  invalidateScoreCaches,
  teamHistoryReadCache,
} from "@/lib/cache/serverCache";
import {
  resolveTeamPresentationOrder,
  type RawSlotOrderRow,
} from "@/lib/evaluations/presentationOrder";

describe("Team presentation order resolution", () => {
  it("resolves each team's own 1-based position sorted by start_time ASC, number ASC", () => {
    const slots: RawSlotOrderRow[] = [
      { number: 3, start_time: "14:20", team_number: 7, origin: "purchase" },
      { number: 1, start_time: "14:00", team_number: 2, origin: "draw" },
      { number: 2, start_time: "14:10", team_number: null, origin: null },
      { number: 4, start_time: "14:30", team_number: 5, origin: "draw" },
    ];

    const team7 = resolveTeamPresentationOrder({
      teamNumber: 7,
      slots,
      baseDurationMinutes: 5,
      presentation: { status: "upcoming", extra_seconds: 60 },
    });
    expect(team7).toEqual({
      position: 3,
      ordinal: "3rd",
      totalSlots: 4,
      slotNumber: 3,
      startTime: "14:20",
      origin: "purchase",
      status: "upcoming",
      extraSeconds: 60,
      grantedTimeLabel: "5 min + 1 min (6 min)",
    });

    const team2 = resolveTeamPresentationOrder({
      teamNumber: 2,
      slots,
      baseDurationMinutes: 5,
      presentation: { status: "current", extra_seconds: 0 },
    });
    expect(team2?.position).toBe(1);
    expect(team2?.ordinal).toBe("1st");
    expect(team2?.status).toBe("current");

    // Unassigned team sees null instead of another team's position
    const team9 = resolveTeamPresentationOrder({
      teamNumber: 9,
      slots,
      baseDurationMinutes: 5,
      presentation: null,
    });
    expect(team9).toBeNull();
  });

  it("returns null when no slots are configured yet", () => {
    expect(
      resolveTeamPresentationOrder({
        teamNumber: 1,
        slots: [],
        baseDurationMinutes: 5,
      }),
    ).toBeNull();
  });
});

describe("Organizer updates synchronize participant presentation order without DB writes", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    invalidateScoreCaches();
  });

  afterEach(() => {
    invalidateScoreCaches();
  });

  it("reflects organizer assignment & reordering in getTeamHistoryData and GET /api/team/history for session team only", async () => {
    let slotsState: RawSlotOrderRow[] = [
      { number: 1, start_time: "14:00", team_number: null, origin: null },
      { number: 2, start_time: "14:10", team_number: null, origin: null },
      { number: 3, start_time: "14:20", team_number: null, origin: null },
    ];
    const presByTeam = new Map<
      number,
      { status: "upcoming" | "current" | "finished"; extra_seconds: number }
    >();
    let activeSessionTeam = 4;

    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/auth/session", () => ({
      requireTeamSession: vi.fn(async () => ({
        ok: true,
        session: { role: "team" as const, teamNumber: activeSessionTeam },
      })),
    }));
    vi.doMock("@/lib/config/loader", () => ({
      getConfig: () => ({
        settings: {
          event_name: "HackIn9",
          labels: {
            currency_short: "HP",
            currency_name: "Hack Points",
            team: "Team",
          },
        },
        scoring: { starting_points: 0, expected_max_total: 100 },
        offers: { presentation_slot: { base_duration_minutes: 5 } },
      }),
    }));
    vi.doMock("@/lib/db/pg", () => ({
      withPgQuery: async <T>(
        fn: (client: {
          query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>;
        }) => Promise<T>,
      ) =>
        fn({
          query: async (_sql: string, params: unknown[]) => {
            const teamNum = Number(params[0]);
            const pres = presByTeam.get(teamNum) ?? null;
            return {
              rows: [
                {
                  team_row: {
                    number: teamNum,
                    name: `Team ${teamNum} Squad`,
                    failed_attempts: 0,
                    locked_until: null,
                  },
                  total_value: 20,
                  members: [],
                  activities: [],
                  all_teams: [
                    { number: 4, name: "Team 4 Squad" },
                    { number: 6, name: "Team 6 Squad" },
                  ],
                  movements: [],
                  team_presentation: pres,
                  all_slots: slotsState,
                },
              ],
            };
          },
        }),
    }));

    const { getTeamHistoryData } = await import("@/lib/team/historyService");
    const { GET } = await import("@/app/api/team/history/route");

    // 1. Before any order is assigned, Team 4 gets presentationOrder = null
    const beforeRes = await GET();
    expect(beforeRes.status).toBe(200);
    const beforeBody = (await beforeRes.json()) as {
      team: { number: number };
      presentationOrder: unknown;
    };
    expect(beforeBody.team.number).toBe(4);
    expect(beforeBody.presentationOrder).toBeNull();

    // 2. Organizer assigns Team 4 to #3 and Team 6 to #1, invalidating team history cache
    slotsState = [
      { number: 1, start_time: "14:00", team_number: 6, origin: "draw" },
      { number: 2, start_time: "14:10", team_number: null, origin: null },
      { number: 3, start_time: "14:20", team_number: 4, origin: "purchase" },
    ];
    invalidateScoreCaches();

    const afterRes = await GET();
    const afterBody = (await afterRes.json()) as {
      presentationOrder: {
        position: number;
        ordinal: string;
        startTime: string;
      } | null;
    };
    expect(afterBody.presentationOrder).toMatchObject({
      position: 3,
      ordinal: "3rd",
      startTime: "14:20",
    });

    // Team 6 sees its own position (#1), never Team 4's (#3)
    activeSessionTeam = 6;
    const team6Res = await GET();
    const team6Body = (await team6Res.json()) as {
      team: { number: number };
      presentationOrder: { position: number; ordinal: string } | null;
    };
    expect(team6Body.team.number).toBe(6);
    expect(team6Body.presentationOrder).toMatchObject({
      position: 1,
      ordinal: "1st",
    });

    // 3. Organizer updates Team 4's slot & status -> latest order shown immediately
    slotsState = [
      { number: 1, start_time: "14:00", team_number: 6, origin: "draw" },
      { number: 2, start_time: "14:10", team_number: 4, origin: "draw" },
      { number: 3, start_time: "14:20", team_number: null, origin: null },
    ];
    presByTeam.set(4, { status: "current", extra_seconds: 120 });
    invalidateScoreCaches([4]);

    const updated = await getTeamHistoryData(4, { includeCancelled: false });
    expect(updated?.presentationOrder).toMatchObject({
      position: 2,
      ordinal: "2nd",
      startTime: "14:10",
      status: "current",
      grantedTimeLabel: "5 min + 2 min (7 min)",
    });
  });

  it("wheel service spinWheel invalidates cached team history so participants see updated order immediately", async () => {
    teamHistoryReadCache.set("2:0:0", { stale: true });
    expect(teamHistoryReadCache.get("2:0:0")).toEqual({ stale: true });

    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/activities/organizersCache", () => ({
      verifyOrganizerCached: vi.fn(async (name: string) => name),
    }));
    vi.doMock("@/lib/config/loader", () => ({
      getConfig: () => ({
        offers: { presentation_slot: { base_duration_minutes: 5 } },
      }),
    }));
    vi.doMock("@/lib/supabase/realtime", () => ({
      broadcastRealtimeEvent: vi.fn(async () => undefined),
    }));
    vi.doMock("@/lib/db/pg", () => ({
      withPgQuery: vi.fn(),
      withPgTransaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn({}),
    }));
    vi.doMock("@/lib/wheel/wheelState", () => ({
      loadWheelSnapshotInTx: vi.fn(),
      spinWheelInTx: vi.fn(async () => ({
        team: { teamNumber: 2, teamName: "Beta" },
        slot: {
          position: 1,
          slotNumber: 1,
          startTime: "14:00",
          teamNumber: 2,
          teamName: "Beta",
          origin: "draw",
          extraSeconds: 0,
          grantedTimeLabel: "5m",
          assignedAt: "2026-12-07T14:00:00Z",
        },
        remainingTeams: [],
        remainingSlots: [],
        snapshot: {
          slots: [],
          remainingTeams: [],
          remainingSlotsCount: 0,
          totalSlotsCount: 1,
          slotPurchasesStatus: "closed",
          slotDrawDone: true,
          baseDurationMinutes: 5,
        },
        lastRemaining: false,
      })),
    }));

    const { spinWheel } = await import("@/lib/wheel/service");
    await spinWheel("Amine");

    expect(teamHistoryReadCache.get("2:0:0")).toBeUndefined();
  });
});

describe("Participant TeamDashboard presentation order UI", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("renders unassigned empty message, assigned team order without edit controls, and subscribes to order sync events", async () => {
    let subscribedEvents: string[] = [];

    vi.doMock("next/navigation", () => ({
      useRouter: () => ({
        push: vi.fn(),
        replace: vi.fn(),
        refresh: vi.fn(),
      }),
    }));
    vi.doMock("next/link", () => ({
      default: ({
        href,
        children,
      }: {
        href: string;
        children: React.ReactNode;
      }) => React.createElement("a", { href }, children),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: (opts: { events: string[] }) => {
        subscribedEvents = opts.events;
        return "live" as const;
      },
    }));

    const { TeamDashboard } = await import("@/components/team/TeamDashboard");

    const basePayload = {
      eventName: "HackIn9",
      labels: {
        currency_short: "HP",
        currency_name: "Hack Points",
        team: "Team",
      },
      team: { number: 3, name: "Pioneers" },
      members: [{ id: 1, name: "Lina" }],
      total: 45,
      activities: [],
      otherEntries: [],
    };

    // 1. No order assigned yet
    const pendingHtml = renderToStaticMarkup(
      React.createElement(TeamDashboard, {
        initialData: { ...basePayload, presentationOrder: null },
      }),
    );
    expect(pendingHtml).toContain("Presentation order");
    expect(pendingHtml).toContain(
      "The presentation order has not been announced yet.",
    );
    expect(pendingHtml).toContain("Pending");
    expect(subscribedEvents).toEqual([
      "ranking_updated",
      "activity_state_updated",
      "evaluation_window_updated",
    ]);

    // 2. Order assigned -> Team sees its own #3 / 3rd position read-only
    const assignedHtml = renderToStaticMarkup(
      React.createElement(TeamDashboard, {
        initialData: {
          ...basePayload,
          presentationOrder: {
            position: 3,
            ordinal: "3rd",
            totalSlots: 10,
            slotNumber: 3,
            startTime: "14:20",
            origin: "draw",
            status: "upcoming",
            extraSeconds: 0,
            grantedTimeLabel: "5m",
          },
        },
      }),
    );
    expect(assignedHtml).toContain("Your presentation order:");
    expect(assignedHtml).toContain("#3");
    expect(assignedHtml).toContain(
      "Your team is scheduled to present 3rd.",
    );
    expect(assignedHtml).toContain("Start 14:20");
    expect(assignedHtml).toContain("Duration 5m");
    expect(assignedHtml).toContain("Random draw");
    expect(assignedHtml).not.toContain("The presentation order has not been announced yet.");
    // Participants cannot modify the order (no spin/change buttons on participant view)
    expect(assignedHtml).not.toContain("<input");
    expect(assignedHtml).not.toContain("Rename team");
  });
});
