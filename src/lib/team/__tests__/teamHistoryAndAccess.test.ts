import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { groupMovementChains } from "@/lib/movements/chains";
import { sortGlobalStandings } from "@/lib/ranking/utils";
import {
  buildTeamHistoryViewModel,
  formatActivityResultText,
  type RawTeamMovementRow,
  type TeamHistoryActivityDef,
} from "../historyPresenter";

const mockRequireTeamSession = vi.fn();
const mockRequireTechSession = vi.fn();
const mockGetTeamHistoryData = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  requireTeamSession: () => mockRequireTeamSession(),
  requireTechSession: () => mockRequireTechSession(),
}));

vi.mock("@/lib/team/historyService", () => ({
  getTeamHistoryData: (
    teamNumber: number,
    options: { includeCancelled: boolean },
  ) => mockGetTeamHistoryData(teamNumber, options),
}));

vi.mock("@/lib/config/loader", () => ({
  getConfig: () => ({
    settings: {
      event_name: "HackIn9",
      labels: { currency_short: "HP", team: "Team" },
    },
    scoring: { starting_points: 0, expected_max_total: 100 },
  }),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdminClient: () => ({}),
}));

vi.mock("@/lib/db/pg", () => ({
  withPgQuery: vi.fn(async () => ({ rows: [], rowCount: 0 })),
  withPgTransaction: vi.fn(async () => undefined),
}));

describe("global ranking & team history presentation", () => {
  it("preserves tied ranks and orders tied teams by teamNumber ascending", () => {
    const sorted = sortGlobalStandings([
      { teamNumber: 5, name: "Team Echo", total: 40, rank: 2, activeMovements: 2 },
      { teamNumber: 2, name: "Team Beta", total: 40, rank: 2, activeMovements: 3 },
      { teamNumber: 1, name: "Team Alpha", total: 55, rank: 1, activeMovements: 3 },
      { teamNumber: 4, name: "Team Delta", total: 15, rank: 4, activeMovements: 1 },
    ]);

    expect(sorted.map((s) => ({ rank: s.rank, teamNumber: s.teamNumber }))).toEqual([
      { rank: 1, teamNumber: 1 },
      { rank: 2, teamNumber: 2 },
      { rank: 2, teamNumber: 5 },
      { rank: 4, teamNumber: 4 },
    ]);
  });

  it("formats activity result texts cleanly in English for every rule type", () => {
    expect(
      formatActivityResultText("member_validation", {
        validatedCount: 3,
        totalMembers: 4,
        status: "incomplete",
      }),
    ).toBe("Arrived, 3/4 members");

    expect(
      formatActivityResultText("member_validation", {
        validatedCount: 4,
        totalMembers: 4,
        status: "complete",
        bonusRank: 1,
      }),
    ).toBe("Complete, 1st");

    expect(
      formatActivityResultText("letters_words_counter", {
        lettersCount: 6,
        validWordsCount: 1,
      }),
    ).toBe("6 letters, 1 valid word");

    expect(formatActivityResultText("ranking", { participated: true, place: 2 })).toBe(
      "2nd place",
    );
    expect(
      formatActivityResultText("ranking", { status: "pitched", participated: true, place: null }),
    ).toBe("Pitched");
    expect(formatActivityResultText("ranking", { participated: true, place: null })).toBe(
      "Participated",
    );

    expect(formatActivityResultText("capped_counter", { count: 2 })).toBe("2 digits found");
    expect(formatActivityResultText("capped_counter", { digits: 1 })).toBe("1 digit found");
    expect(formatActivityResultText("capped_counter", { totalDigits: 3 })).toBe("3 digits found");
  });

  it("groups activities in sort_order with Not done rows and places spendings chronologically", () => {
    const activities: TeamHistoryActivityDef[] = [
      { id: "shark_tank_pitch", name: "Shark Tank Pitch", sort_order: 3, rule_type: "ranking" },
      { id: "on_time_checkin", name: "On-Time Check-in", sort_order: 1, rule_type: "member_validation" },
      { id: "secret_card_deduction", name: "Secret Card Deduction", sort_order: 5, rule_type: "capped_counter" },
    ];

    const movements: RawTeamMovementRow[] = [
      {
        id: 1,
        team_number: 1,
        kind: "activity",
        points: 15,
        status: "active",
        activity_id: "on_time_checkin",
        label: null,
        title: null,
        result: { validatedCount: 4, totalMembers: 4, status: "complete", bonusRank: 1 },
        entered_by: "Hamza",
        created_at: "2026-12-03T08:15:00Z",
        cancelled_by: null,
        cancelled_at: null,
      },
      {
        id: 2,
        team_number: 1,
        kind: "activity",
        points: 14,
        status: "cancelled",
        activity_id: "shark_tank_pitch",
        label: null,
        title: null,
        result: { participated: true, place: 3 },
        entered_by: "Hamza",
        created_at: "2026-12-03T09:00:00Z",
        cancelled_by: "Sonia",
        cancelled_at: "2026-12-03T09:10:00Z",
      },
      {
        id: 3,
        team_number: 1,
        kind: "slot_purchase",
        points: -25,
        status: "active",
        activity_id: null,
        label: null,
        title: "Achat de creneau",
        result: { slotNumber: 4, startTime: "10:36" },
        entered_by: "Hamza",
        created_at: "2026-12-03T10:00:00Z",
        cancelled_by: null,
        cancelled_at: null,
      },
      {
        id: 4,
        team_number: 1,
        kind: "transfer",
        points: -12,
        status: "active",
        activity_id: null,
        label: null,
        title: "Echange de HP",
        result: { role: "buyer", relatedTeamNumber: 5, relatedTeamName: "Team Echo", digitPosition: 2 },
        entered_by: "Hamza",
        created_at: "2026-12-03T10:30:00Z",
        cancelled_by: null,
        cancelled_at: null,
      },
    ];

    const teamView = buildTeamHistoryViewModel({
      activities,
      movements,
      includeCancelled: false,
    });

    expect(teamView.activities.map((a) => a.activityId)).toEqual([
      "on_time_checkin",
      "shark_tank_pitch",
      "secret_card_deduction",
    ]);
    expect(teamView.activities[0]).toMatchObject({
      done: true,
      points: 15,
      resultText: "Complete, 1st",
    });
    expect(teamView.activities[1]).toMatchObject({
      done: false,
      points: 0,
      statusLabel: "Not done",
      movements: [],
    });
    expect(teamView.otherEntries.map((o) => o.title)).toEqual([
      "Slot purchase: slot 4",
      "Exchange with team 5 (Team Echo), digit 2",
    ]);

    const techView = buildTeamHistoryViewModel({
      activities,
      movements,
      includeCancelled: true,
    });
    expect(techView.activities[1].movements).toHaveLength(1);
    expect(techView.activities[1].movements[0].status).toBe("cancelled");
    expect(techView.activities[1].movements[0].cancelledBy).toBe("Sonia");
  });

  it("keeps Secret Card target teams private in team history while showing target breakdowns and ceiling details in tech view", () => {
    const activities: TeamHistoryActivityDef[] = [
      { id: "secret_card_deduction", name: "Secret Card Deduction", sort_order: 5, rule_type: "capped_counter" },
    ];
    const teamNamesByNumber = new Map<number, string>([
      [1, "Team Alpha"],
      [4, "Team Delta"],
      [6, "Team Foxtrot"],
    ]);
    const movements: RawTeamMovementRow[] = [
      {
        id: 2,
        team_number: 1,
        kind: "activity",
        points: 6,
        status: "cancelled",
        activity_id: "secret_card_deduction",
        label: null,
        title: null,
        result: { digitsByTarget: { "4": 2, "6": 1 }, totalDigits: 3 },
        entered_by: "Hamza",
        created_at: "2026-12-03T10:00:00Z",
        cancelled_by: "Hamza",
        cancelled_at: "2026-12-03T10:05:00Z",
        replaces_id: null,
      },
      {
        id: 3,
        team_number: 1,
        kind: "activity",
        points: 5,
        status: "active",
        activity_id: "secret_card_deduction",
        label: null,
        title: null,
        result: {
          digitsByTarget: { "4": 4 },
          totalDigits: 4,
          capped: true,
          ceilingCapped: true,
          computedPoints: 8,
          earnedCeiling: 100,
        },
        entered_by: "Hamza",
        created_at: "2026-12-03T10:05:00Z",
        cancelled_by: null,
        cancelled_at: null,
        replaces_id: 2,
      },
    ];

    const teamView = buildTeamHistoryViewModel({
      activities,
      movements,
      includeCancelled: false,
      includeTechDetails: false,
      teamNamesByNumber,
    });
    expect(teamView.activities[0].resultText).toBe("4 digits found");
    expect(teamView.activities[0].points).toBe(5);
    expect(teamView.activities[0].techDetailText).toBeUndefined();
    const serialized = JSON.stringify(teamView);
    expect(serialized).not.toContain("Team Delta");
    expect(serialized).not.toContain("digitsByTarget");

    const techView = buildTeamHistoryViewModel({
      activities,
      movements,
      includeCancelled: true,
      includeTechDetails: true,
      teamNamesByNumber,
    });
    expect(techView.activities[0].techDetailText).toContain("→ 4 · Team Delta: 4 digits");
    expect(techView.activities[0].techDetailText).toContain("Stored 5, computed 8 (ceiling 100 reached)");
  });

  it("groups replaces_id revision chains under one head and excludes cancelled revisions for teams", () => {
    const ledger = [
      { id: 30, replaces_id: 20, status: "active" as const, points: 12 },
      { id: 20, replaces_id: 10, status: "cancelled" as const, points: 8 },
      { id: 10, replaces_id: null, status: "cancelled" as const, points: 4 },
      { id: 5, replaces_id: null, status: "active" as const, points: -25 },
    ];
    const chains = groupMovementChains(ledger);
    expect(chains).toHaveLength(2);
    expect(chains[0].head.id).toBe(30);
    expect(chains[0].olderRevisions.map((r) => r.id)).toEqual([20, 10]);
    expect(chains[1].head.id).toBe(5);
    expect(chains[1].olderRevisions).toEqual([]);
  });
});

describe("access control for team history and tech routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses only the session teamNumber for /api/team/history even if client tries another team", async () => {
    mockRequireTeamSession.mockResolvedValue({
      ok: true,
      session: { role: "team", teamNumber: 1 },
    });
    mockGetTeamHistoryData.mockResolvedValue({
      eventName: "HackIn9",
      labels: { currency_short: "HP", currency_name: "Hack Points", team: "Team" },
      team: { number: 1, name: "Team Alpha" },
      members: [],
      total: 20,
      activities: [],
      otherEntries: [],
    });

    const { GET } = await import("@/app/api/team/history/route");
    const response = await GET();

    expect(response.status).toBe(200);
    expect(mockGetTeamHistoryData).toHaveBeenCalledTimes(1);
    expect(mockGetTeamHistoryData).toHaveBeenCalledWith(1, {
      includeCancelled: false,
    });
  });

  it("refuses unauthenticated requests to /api/team/history with 401", async () => {
    mockRequireTeamSession.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "Authentication required." }, { status: 401 }),
    });

    const { GET } = await import("@/app/api/team/history/route");
    const response = await GET();

    expect(response.status).toBe(401);
    expect(mockGetTeamHistoryData).not.toHaveBeenCalled();
  });

  it("refuses a team session opening /api/tech/ranking or /api/tech/teams/[number] with 403", async () => {
    mockRequireTechSession.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ error: "Access denied." }, { status: 403 }),
    });

    const rankingRoute = await import("@/app/api/tech/ranking/route");
    const techTeamRoute = await import("@/app/api/tech/teams/[number]/route");

    const rankingRes = await rankingRoute.GET();
    const techTeamRes = await techTeamRoute.GET(new Request("http://localhost/api/tech/teams/2"), {
      params: Promise.resolve({ number: "2" }),
    });

    expect(rankingRes.status).toBe(403);
    expect(techTeamRes.status).toBe(403);
    expect(mockGetTeamHistoryData).not.toHaveBeenCalled();
  });
});
