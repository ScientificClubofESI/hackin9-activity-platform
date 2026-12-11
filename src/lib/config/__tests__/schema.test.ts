import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  getConfiguredTeamCount,
  parseAndValidateConfig,
} from "@/lib/config/loader";

function buildValidConfig() {
  return {
    settings: {
      event_name: "HackIn9",
      ui_language: "en",
      labels: {
        currency_short: "HP",
        currency_name: "Hack Points",
        team: "team",
        technical_team: "technical team",
        secret_card: "Secret Card",
      },
      modules: { points: true, evaluation: true },
    },
    access: {
      code_length: 4,
      max_failed_attempts: 5,
      lockout_minutes: 10,
      session_duration_hours: 72,
    },
    technical_team: { code: "0000" },
    organizers: ["Org A", "Org B"],
    teams: [
      { number: 1, name: "Alpha", code: "1111", members: ["Alice", "Bob"] },
      { number: 2, name: "Bravo", code: "2222", members: ["Carol", "Dave"] },
    ],
    scoring: {
      starting_points: 0,
      allow_negative_total: false,
      expected_max_total: 92,
      team_earned_ceiling: 100,
    },
    activities: [
      {
        id: "on_time_checkin",
        name: "On-Time Check-in",
        order: 1,
        rule_type: "member_validation",
        input_mode: "member_validation_table",
        params: {
          participation_points: 5,
          min_validated_members: 1,
          completion_bonus: { top_n: 3, points: 10 },
          absence_points: 0,
        },
        min_points: 0,
        max_points: 15,
      },
      {
        id: "find_the_word",
        name: "Find the Word",
        order: 2,
        rule_type: "letters_words_counter",
        input_mode: "counter_and_word_list",
        params: {
          points_per_letter: 1,
          points_per_word: 3,
          floor_points: 5,
          cap_points: 20,
          absence_points: 0,
        },
        min_points: 0,
        max_points: 20,
      },
      {
        id: "shark_tank_pitch",
        name: "Shark Tank Pitch",
        order: 3,
        rule_type: "ranking",
        input_mode: "ranking_podium",
        params: {
          podium_points: [34, 24, 14],
          participation_points: 4,
          participation_default: "absent",
          absence_points: 0,
        },
        min_points: 0,
        max_points: 34,
      },
      {
        id: "random_object_game",
        name: "Random Object Game",
        order: 4,
        rule_type: "ranking",
        input_mode: "ranking_podium",
        params: {
          podium_points: [15, 13, 10],
          participation_points: 6,
          participation_default: "present",
          absence_points: 0,
        },
        min_points: 0,
        max_points: 15,
      },
      {
        id: "secret_card_deduction",
        name: "Secret Card Deduction",
        order: 5,
        rule_type: "capped_counter",
        input_mode: "counter",
        params: {
          points_per_unit: 2,
          unit_label: "correct digit",
          max_units: 4,
          cap_scope: "per_target",
          cap_points: 8,
          floor_points: 0,
        },
        min_points: 0,
        max_points: 8,
      },
    ],
    offers: {
      presentation_slot: {
        enabled: true,
        name: "Slot",
        price: 45,
        max_per_team: 1,
        slot_exclusive: true,
        random_draw_for_remaining: true,
        slots: [
          { number: 1, start_time: "10:00" },
          { number: 2, start_time: "10:12" },
        ],
        base_duration_minutes: 10,
      },
      extra_time: {
        enabled: true,
        name: "Extra Time",
        step_seconds: 30,
        tiers: [
          { added_seconds: 30, total_cost: 10 },
          { added_seconds: 60, total_cost: 22 },
        ],
        one_active_tier_per_team: true,
        upgrade_pays_difference: true,
        downgrade_allowed: false,
      },
      transfers: {
        enabled: true,
        min_amount: 1,
        secret_card_digit_positions: [1, 2, 3, 4],
        require_digit_verified: true,
      },
    },
    evaluation: {
      enabled: true,
      scale: { min: 1, max: 5 },
      justification: { min_length: 10, max_length: 300 },
      ui_language: "en",
      one_submission_per_device_per_team: true,
    },
  };
}

describe("hackinConfigSchema", () => {
  it("accepts a valid configuration matching the schema", () => {
    const cfg = parseAndValidateConfig(buildValidConfig());
    expect(cfg.teams).toHaveLength(2);
    expect(cfg.activities).toHaveLength(5);

    const techCse = buildValidConfig();
    techCse.technical_team.code = "cse19";
    expect(parseAndValidateConfig(techCse).technical_team.code).toBe("cse19");

    const alphanumericTech = buildValidConfig();
    alphanumericTech.technical_team.code = "HackIn9-Tech#2026!";
    const parsedTech = parseAndValidateConfig(alphanumericTech);
    expect(parsedTech.technical_team.code).toBe("HackIn9-Tech#2026!");
  });

  it("rejects duplicate team numbers, duplicate organizers, and invalid 4-digit codes", () => {
    const bad = buildValidConfig();
    bad.teams[1].number = 1;
    bad.teams[0].code = "12ab";
    bad.organizers.push("org a");

    expect(() => parseAndValidateConfig(bad)).toThrow(
      /Duplicate team number: 1/,
    );
  });

  it("rejects mismatched expected_max_total or invalid podium ordering", () => {
    const bad = buildValidConfig();
    bad.scoring.expected_max_total = 99;
    expect(() => parseAndValidateConfig(bad)).toThrow(/expected_max_total/);

    const badPodium = buildValidConfig();
    (badPodium.activities[2].params as { podium_points: number[] }).podium_points = [
      14, 24, 14,
    ];
    expect(() => parseAndValidateConfig(badPodium)).toThrow(
      /ordered from highest to lowest/,
    );
  });

  it("scales per_target max_points with team count and accepts null team_earned_ceiling", () => {
    const scaled = buildValidConfig();
    scaled.teams.push(
      { number: 3, name: "Charlie", code: "3333", members: ["Eve"] },
      { number: 4, name: "Delta", code: "4444", members: ["Frank"] },
    );
    scaled.offers.presentation_slot.slots = [
      { number: 1, start_time: "10:00" },
      { number: 2, start_time: "10:12" },
      { number: 3, start_time: "10:24" },
      { number: 4, start_time: "10:36" },
    ];
    // 4 teams -> 3 targets * 8 = 24 for secret_card_deduction; total = 15+20+15+34+24 = 108
    scaled.activities[4].max_points = 24;
    scaled.scoring.expected_max_total = 108;
    scaled.scoring.team_earned_ceiling = null as unknown as number;

    const parsed = parseAndValidateConfig(scaled);
    expect(parsed.scoring.team_earned_ceiling).toBeNull();
    expect(parsed.activities[4].max_points).toBe(24);
  });

  it("allows unnamed teams and defaults settings.teams.default_name_template", () => {
    const unnamed = buildValidConfig();
    unnamed.teams = [
      { number: 1, code: "1111", members: ["Alice", "Bob"] } as never,
      { number: 2, code: "2222", members: ["Carol", "Dave"] } as never,
    ];

    const parsed = parseAndValidateConfig(unnamed);
    expect(parsed.settings.teams.default_name_template).toBe("Team {number}");
    expect(parsed.teams[0].name).toBeUndefined();
    expect(parsed.teams[1].name).toBeUndefined();

    // Missing or blank code is allowed for UNSET teams waiting to be provisioned at import
    const pendingCodes = buildValidConfig();
    pendingCodes.teams[1] = { number: 2, code: "" } as never;
    const parsedPending = parseAndValidateConfig(pendingCodes);
    expect(parsedPending.teams[1].code).toBe("");

    // Non-empty invalid code format must still be rejected
    const badCode = buildValidConfig();
    badCode.teams[0].code = "12ab";
    expect(() => parseAndValidateConfig(badCode)).toThrow(
      /must be exactly 4 numeric digits/,
    );
  });

  it("rejects explicit team names matching another team's default placeholder or duplicating another explicit name", () => {
    const placeholderConflict = buildValidConfig();
    placeholderConflict.teams = [
      { number: 1, name: "Team 2", code: "1111", members: ["Alice"] },
      { number: 2, code: "2222", members: ["Carol"] } as never,
    ];
    expect(() => parseAndValidateConfig(placeholderConflict)).toThrow(
      /conflicts with another team's default name/,
    );

    const dupNames = buildValidConfig();
    dupNames.teams[1].name = "alpha";
    expect(() => parseAndValidateConfig(dupNames)).toThrow(/Duplicate team name/);
  });

  it("accepts single organizer1 entry and teams without static members arrays", () => {
    const cleaned = buildValidConfig();
    cleaned.organizers = ["organizer1"];
    cleaned.teams = [
      { number: 1, code: "1111" } as never,
      { number: 2, code: "2222", members: [] } as never,
    ];

    const parsed = parseAndValidateConfig(cleaned);
    expect(parsed.organizers).toEqual(["organizer1"]);
    expect(parsed.teams[0].members).toEqual([]);
    expect(parsed.teams[1].members).toEqual([]);
  });

  it("validates 11-team configuration with centralized teamCount, 11 slots, 80 HP Secret Card max, and 164 expected_max_total", () => {
    const eleven = buildValidConfig() as ReturnType<typeof buildValidConfig> & {
      teamCount?: number;
    };
    eleven.teamCount = 11;
    eleven.teams = Array.from({ length: 11 }, (_, idx) => ({
      number: idx + 1,
      name: `TeamName${idx + 1}`,
      code: String(1111 + idx).padStart(4, "0"),
      members: [],
    }));
    eleven.offers.presentation_slot.slots = Array.from({ length: 11 }, (_, idx) => {
      const totalMins = 10 * 60 + idx * 12;
      const hh = String(Math.floor(totalMins / 60)).padStart(2, "0");
      const mm = String(totalMins % 60).padStart(2, "0");
      return { number: idx + 1, start_time: `${hh}:${mm}` };
    });
    // 11 teams -> 10 target teams x 8 HP cap = 80 HP; total = 15+20+34+15+80 = 164
    eleven.activities[4].max_points = 80;
    eleven.scoring.expected_max_total = 164;

    const parsed = parseAndValidateConfig(eleven);
    expect(getConfiguredTeamCount(parsed)).toBe(11);
    expect(parsed.teams).toHaveLength(11);
    expect(parsed.offers.presentation_slot.slots).toHaveLength(11);
    expect(parsed.activities[4].max_points).toBe(80);
    expect(parsed.scoring.expected_max_total).toBe(164);

    eleven.teamCount = 10;
    expect(() => parseAndValidateConfig(eleven)).toThrow(/teamCount/);
  });
});
