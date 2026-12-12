import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  CONFIG_CACHE_TTL_MS,
  getConfig,
  invalidateConfigCache,
} from "@/lib/config/loader";
import type { HackinConfig } from "@/lib/config/schema";
import {
  compareOfferPrices,
  formatPriceComparisonReport,
} from "../../../../scripts/check-prices";
import {
  syncActivitiesOnImport,
  syncExtraTimeTiersOnImport,
  syncMembersOnImport,
  syncOrganizersOnImport,
  syncSettingsOnImport,
  syncTeamsOnImport,
  type ImportQueryClient,
} from "../../../../scripts/import-config";

function buildImportConfig(
  teams: Array<{ number: number; name?: string; code: string }>,
): HackinConfig {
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
      teams: {
        default_name_template: "Team {number}",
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
    organizers: ["Org A"],
    teams: teams.map((t) => ({ ...t, members: ["Member 1"] })),
    scoring: {
      starting_points: 0,
      allow_negative_total: false,
      expected_max_total: 0,
      team_earned_ceiling: 100,
    },
    activities: [],
    offers: {
      presentation_slot: {
        enabled: true,
        name: "Slot",
        price: 10,
        max_per_team: 1,
        slot_exclusive: true,
        random_draw_for_remaining: true,
        slots: [{ number: 1, start_time: "10:00" }],
        base_duration_minutes: 10,
      },
      extra_time: {
        enabled: true,
        name: "Extra Time",
        step_seconds: 30,
        tiers: [{ added_seconds: 30, total_cost: 5 }],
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
      close_grace_seconds: 10,
    },
  };
}

describe("syncTeamsOnImport", () => {
  it("inserts unnamed teams with template placeholder, preserves chosen names on re-import, and skips unchanged hashes", async () => {
    const dbTeams = [
      { number: 1, name: "Pioneers", code_hash: "hash:1111" },
      { number: 2, name: "Team 2", code_hash: "hash:2222" },
    ];

    const hashCode = vi.fn(async (plain: string) => `hash:${plain}`);
    const compareCode = vi.fn(
      async (plain: string, hash: string) => hash === `hash:${plain}`,
    );

    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        if (
          sql.includes("SELECT number, name, code_hash FROM teams") ||
          sql.includes("SELECT number, name FROM teams")
        ) {
          return {
            rows: [...dbTeams]
              .sort((a, b) => a.number - b.number)
              .map((r) => ({ ...r })) as unknown as R[],
            rowCount: dbTeams.length,
          };
        }
        if (sql.startsWith("INSERT INTO teams")) {
          dbTeams.push({
            number: Number(params?.[0]),
            name: String(params?.[1]),
            code_hash: String(params?.[2]),
          });
          return { rows: [] as R[], rowCount: 1 };
        }
        if (sql.startsWith("UPDATE teams")) {
          const teamNum = Number(params?.[0]);
          const row = dbTeams.find((r) => r.number === teamNum);
          if (row) {
            row.name = String(params?.[1]);
            row.code_hash = String(params?.[2]);
          }
          return { rows: [] as R[], rowCount: row ? 1 : 0 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    const config = buildImportConfig([
      // Team 1 has chosen name "Pioneers" in DB -> must NOT be overwritten even if config omits name or sets an explicit one
      { number: 1, name: "Ignored Override", code: "1111" },
      // Team 2 is still unnamed in DB ("Team 2"), config omits name -> remains "Team 2"
      { number: 2, code: "2222" },
      // Team 3 is brand new with omitted name -> inserted as "Team 3"
      { number: 3, code: "3333" },
    ]);

    const result = await syncTeamsOnImport(
      client,
      config,
      hashCode,
      compareCode,
    );

    expect(dbTeams).toEqual([
      { number: 1, name: "Pioneers", code_hash: "hash:1111" },
      { number: 2, name: "Team 2", code_hash: "hash:2222" },
      { number: 3, name: "Team 3", code_hash: "hash:3333" },
    ]);
    // Only team 3 was hashed (teams 1 and 2 matched existing hashes)
    expect(hashCode).toHaveBeenCalledTimes(1);
    expect(hashCode).toHaveBeenCalledWith("3333");
    expect(result.stats).toEqual({
      table: "teams",
      inserted: 1,
      updated: 0,
      preserved: 2,
    });
    expect(result.teamStatuses).toEqual([
      { number: 1, name: "Pioneers", unnamed: false },
      { number: 2, name: "Team 2", unnamed: true },
      { number: 3, name: "Team 3", unnamed: true },
    ]);
  });

  it("updates DB placeholder if config provides an explicit name, while never overwriting an already-chosen name", async () => {
    const dbTeams = [
      { number: 1, name: "Team 1", code_hash: "hash:1111" },
      { number: 2, name: "Real Chosen Name", code_hash: "hash:2222" },
    ];

    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        if (
          sql.includes("SELECT number, name, code_hash FROM teams") ||
          sql.includes("SELECT number, name FROM teams")
        ) {
          return {
            rows: [...dbTeams]
              .sort((a, b) => a.number - b.number)
              .map((r) => ({ ...r })) as unknown as R[],
            rowCount: dbTeams.length,
          };
        }
        if (sql.startsWith("UPDATE teams")) {
          const num = Number(params?.[0]);
          const row = dbTeams.find((r) => r.number === num);
          if (row) {
            if (sql.includes("name = $2") && sql.includes("code_hash = $3")) {
              row.name = String(params?.[1]);
              row.code_hash = String(params?.[2]);
            } else if (sql.includes("name = $2")) {
              row.name = String(params?.[1]);
            } else if (sql.includes("code_hash = $2")) {
              row.code_hash = String(params?.[1]);
            }
          }
          return { rows: [] as R[], rowCount: row ? 1 : 0 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    const config = buildImportConfig([
      { number: 1, name: "Explicit Config Alpha", code: "1111" },
      { number: 2, name: "Should Not Overwrite", code: "2222" },
    ]);

    const result = await syncTeamsOnImport(
      client,
      config,
      async (p) => `hash:${p}`,
      async (p, h) => h === `hash:${p}`,
    );

    expect(dbTeams[0].name).toBe("Explicit Config Alpha");
    expect(dbTeams[1].name).toBe("Real Chosen Name");
    expect(result.stats).toEqual({
      table: "teams",
      inserted: 0,
      updated: 1,
      preserved: 1,
    });
  });

  it("syncActivitiesOnImport updates config activities via computeBoundsForRule and NEVER modifies or deletes custom activities", async () => {
    const dbActivities: Array<{
      id: string;
      name: string;
      sort_order: number;
      rule_type: string;
      input_mode: string;
      params: Record<string, unknown>;
      min_points: number;
      max_points: number;
    }> = [
      {
        id: "shark_tank_pitch",
        name: "Old Name",
        sort_order: 3,
        rule_type: "ranking",
        input_mode: "ranking_podium",
        params: {
          podium_points: [10, 5, 2],
          participation_points: 1,
          participation_default: "absent",
          absence_points: 0,
        },
        min_points: 0,
        max_points: 10,
      },
      {
        id: "custom_abc123",
        name: "Arabic Quiz اختبار",
        sort_order: 6,
        rule_type: "capped_counter",
        input_mode: "counter",
        params: {
          points_per_unit: 5,
          unit_label: "completion",
          max_units: 1,
          cap_scope: "per_team",
          cap_points: 5,
          floor_points: 0,
          targeted: false,
          custom: true,
          created_by: "Hamza",
          created_at: "2026-12-06T10:00:00Z",
        },
        min_points: 0,
        max_points: 5,
      },
      {
        id: "flagged_by_param",
        name: "Custom Param Flagged",
        sort_order: 7,
        rule_type: "ranking",
        input_mode: "ranking_podium",
        params: {
          podium_points: [20, 15, 10],
          participation_points: 5,
          participation_default: "absent",
          absence_points: 0,
          custom: true,
        },
        min_points: 0,
        max_points: 20,
      },
    ];

    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        if (sql.includes("SELECT id, params FROM activities")) {
          return {
            rows: dbActivities.map((a) => ({
              id: a.id,
              params: a.params,
            })) as unknown as R[],
            rowCount: dbActivities.length,
          };
        }
        if (sql.includes("INSERT INTO activities")) {
          const id = String(params?.[0]);
          const existing = dbActivities.find((a) => a.id === id);
          if (existing) {
            if (
              existing.id.startsWith("custom_") ||
              existing.params.custom === true
            ) {
              return { rows: [] as R[], rowCount: 0 };
            }
            existing.name = String(params?.[1]);
            existing.sort_order = Number(params?.[2]);
            existing.rule_type = String(params?.[3]);
            existing.input_mode = String(params?.[4]);
            existing.params = JSON.parse(String(params?.[5])) as Record<
              string,
              unknown
            >;
            existing.min_points = Number(params?.[6]);
            existing.max_points = Number(params?.[7]);
            return { rows: [{ inserted: false }] as unknown as R[], rowCount: 1 };
          }
          dbActivities.push({
            id,
            name: String(params?.[1]),
            sort_order: Number(params?.[2]),
            rule_type: String(params?.[3]),
            input_mode: String(params?.[4]),
            params: JSON.parse(String(params?.[5])) as Record<string, unknown>,
            min_points: Number(params?.[6]),
            max_points: Number(params?.[7]),
          });
          return { rows: [{ inserted: true }] as unknown as R[], rowCount: 1 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    const config = buildImportConfig([
      { number: 1, code: "1111" },
      { number: 2, code: "2222" },
    ]);
    config.activities = [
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
      // Even if a conflicting ID appeared in config, custom flag protects DB row
      {
        id: "flagged_by_param",
        name: "Attempted Overwrite",
        order: 1,
        rule_type: "ranking",
        input_mode: "ranking_podium",
        params: {
          podium_points: [10, 5, 2],
          participation_points: 1,
          participation_default: "absent",
          absence_points: 0,
        },
        min_points: 0,
        max_points: 10,
      },
    ];

    const stats = await syncActivitiesOnImport(client, config);
    expect(stats).toEqual({
      table: "activities",
      inserted: 0,
      updated: 1,
      preserved: 2,
    });

    // Config activity updated cleanly
    const shark = dbActivities.find((a) => a.id === "shark_tank_pitch");
    expect(shark?.name).toBe("Shark Tank Pitch");
    expect(shark?.max_points).toBe(34);

    // Custom activities untouched in both content and sort_order
    const custom1 = dbActivities.find((a) => a.id === "custom_abc123");
    expect(custom1?.name).toBe("Arabic Quiz اختبار");
    expect(custom1?.sort_order).toBe(6);

    const custom2 = dbActivities.find((a) => a.id === "flagged_by_param");
    expect(custom2?.name).toBe("Custom Param Flagged");
    expect(custom2?.sort_order).toBe(7);
  });

  it("syncMembersOnImport and syncOrganizersOnImport preserve platform-managed DB rows when config omits static members and keeps only organizer1", async () => {
    const dbOrganizers = [
      { id: 1, name: "organizer1" },
      { id: 2, name: "Ahmed (platform-added)" },
    ];
    const dbMembers = [
      { id: 101, team_number: 1, name: "Yasmine Platform" },
      { id: 102, team_number: 2, name: "Karim Platform" },
    ];

    const queriesExecuted: string[] = [];
    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        queriesExecuted.push(sql);
        if (sql.includes("SELECT name FROM organizers")) {
          return {
            rows: dbOrganizers.map((o) => ({ name: o.name })) as unknown as R[],
            rowCount: dbOrganizers.length,
          };
        }
        if (sql.startsWith("INSERT INTO organizers")) {
          const name = String(params?.[0]);
          if (!dbOrganizers.some((o) => o.name === name)) {
            dbOrganizers.push({ id: dbOrganizers.length + 1, name });
            return { rows: [] as R[], rowCount: 1 };
          }
          return { rows: [] as R[], rowCount: 0 };
        }
        if (sql.includes("SELECT team_number, name FROM members")) {
          return {
            rows: dbMembers.map((m) => ({
              team_number: m.team_number,
              name: m.name,
            })) as unknown as R[],
            rowCount: dbMembers.length,
          };
        }
        if (sql.startsWith("INSERT INTO members")) {
          const teamNum = Number(params?.[0]);
          const name = String(params?.[1]);
          if (
            !dbMembers.some((m) => m.team_number === teamNum && m.name === name)
          ) {
            dbMembers.push({
              id: dbMembers.length + 200,
              team_number: teamNum,
              name,
            });
            return { rows: [] as R[], rowCount: 1 };
          }
          return { rows: [] as R[], rowCount: 0 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    const config = buildImportConfig([
      { number: 1, code: "1111" },
      { number: 2, code: "2222" },
    ]);
    config.organizers = ["organizer1"];
    config.teams = [
      { number: 1, code: "1111", members: [] },
      { number: 2, code: "2222", members: [] },
    ];

    const orgStats = await syncOrganizersOnImport(client, config);
    const memberStats = await syncMembersOnImport(client, config);

    expect(orgStats).toEqual({
      table: "organizers",
      inserted: 0,
      updated: 0,
      preserved: 2,
    });
    expect(memberStats).toEqual({
      table: "members",
      inserted: 0,
      updated: 0,
      preserved: 2,
    });
    expect(dbOrganizers).toEqual([
      { id: 1, name: "organizer1" },
      { id: 2, name: "Ahmed (platform-added)" },
    ]);
    expect(dbMembers).toEqual([
      { id: 101, team_number: 1, name: "Yasmine Platform" },
      { id: 102, team_number: 2, name: "Karim Platform" },
    ]);
    expect(
      queriesExecuted.some((q) => /\b(DELETE|TRUNCATE|UPDATE)\b/i.test(q)),
    ).toBe(false);
  });

  it("scales existing 8-team DB to 11 teams cleanly and remains idempotent across re-imports", async () => {
    const dbTeams = Array.from({ length: 8 }, (_, idx) => {
      const num = idx + 1;
      return {
        number: num,
        name: num === 1 ? "Alpha Chosen" : `Team ${num}`,
        code_hash: `hash:${String(1000 + num)}`,
      };
    });

    const hashCode = vi.fn(async (plain: string) => `hash:${plain}`);
    const compareCode = vi.fn(
      async (plain: string, hash: string) => hash === `hash:${plain}`,
    );

    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        if (
          sql.includes("SELECT number, name, code_hash FROM teams") ||
          sql.includes("SELECT number, name FROM teams")
        ) {
          return {
            rows: [...dbTeams]
              .sort((a, b) => a.number - b.number)
              .map((r) => ({ ...r })) as unknown as R[],
            rowCount: dbTeams.length,
          };
        }
        if (sql.startsWith("INSERT INTO teams")) {
          dbTeams.push({
            number: Number(params?.[0]),
            name: String(params?.[1]),
            code_hash: String(params?.[2]),
          });
          return { rows: [] as R[], rowCount: 1 };
        }
        if (sql.startsWith("UPDATE teams")) {
          const teamNum = Number(params?.[0]);
          const row = dbTeams.find((r) => r.number === teamNum);
          if (row) {
            row.name = String(params?.[1]);
            row.code_hash = String(params?.[2]);
          }
          return { rows: [] as R[], rowCount: row ? 1 : 0 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    const config11 = buildImportConfig(
      Array.from({ length: 11 }, (_, idx) => {
        const num = idx + 1;
        return { number: num, code: String(1000 + num) };
      }),
    );

    const firstRun = await syncTeamsOnImport(
      client,
      config11,
      hashCode,
      compareCode,
    );
    expect(firstRun.stats).toEqual({
      table: "teams",
      inserted: 3,
      updated: 0,
      preserved: 8,
    });
    expect(dbTeams).toHaveLength(11);
    expect(dbTeams[0].name).toBe("Alpha Chosen");
    expect(dbTeams[8]).toEqual({
      number: 9,
      name: "Team 9",
      code_hash: "hash:1009",
    });
    expect(dbTeams[10]).toEqual({
      number: 11,
      name: "Team 11",
      code_hash: "hash:1011",
    });

    const secondRun = await syncTeamsOnImport(
      client,
      config11,
      hashCode,
      compareCode,
    );
    expect(secondRun.stats).toEqual({
      table: "teams",
      inserted: 0,
      updated: 0,
      preserved: 11,
    });
    expect(secondRun.provisionedTeams).toEqual([]);
    expect(dbTeams).toHaveLength(11);
  });

  it("never overwrites existing SET code_hash or names for Teams 1..8, only generates unique non-colliding codes for UNSET Teams 9..11, and is idempotent on re-run", async () => {
    const dbTeams = [
      { number: 1, name: "Team1", code_hash: "hash:1001" },
      { number: 2, name: "Team 2", code_hash: "hash:1002" },
      { number: 3, name: "Team 3", code_hash: "hash:1003" },
      { number: 4, name: "Team 4", code_hash: "hash:1004" },
      { number: 5, name: "Team 5", code_hash: "hash:1005" },
      { number: 6, name: "Team 6", code_hash: "hash:1006" },
      { number: 7, name: "Team 7", code_hash: "hash:1007" },
      { number: 8, name: "Team 8", code_hash: "hash:1008" },
      { number: 9, name: "Team 9", code_hash: "UNSET" },
      { number: 10, name: "Team 10", code_hash: "UNSET" },
      { number: 11, name: "Team 11", code_hash: "UNSET" },
    ];
    const beforeHashes1to8 = dbTeams.slice(0, 8).map((t) => t.code_hash);
    const updatedTeamNumbers: number[] = [];

    const hashCode = vi.fn(async (plain: string) => `hash:${plain}`);
    const compareCode = vi.fn(
      async (plain: string, hash: string) => hash === `hash:${plain}`,
    );

    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        if (
          sql.includes("SELECT number, name, code_hash FROM teams") ||
          sql.includes("SELECT number, name FROM teams")
        ) {
          return {
            rows: [...dbTeams]
              .sort((a, b) => a.number - b.number)
              .map((r) => ({ ...r })) as unknown as R[],
            rowCount: dbTeams.length,
          };
        }
        if (sql.startsWith("UPDATE teams")) {
          const teamNum = Number(params?.[0]);
          updatedTeamNumbers.push(teamNum);
          const row = dbTeams.find((r) => r.number === teamNum);
          if (row && sql.includes("code_hash = $2")) {
            row.code_hash = String(params?.[1]);
          }
          return { rows: [] as R[], rowCount: row ? 1 : 0 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    // Even if config.json has mismatched or empty codes for Teams 1..8 and empty codes for 9..11
    const cfg = buildImportConfig([
      { number: 1, name: "Overwrite Attempt", code: "9999" },
      { number: 2, code: "" },
      { number: 3, code: "8888" },
      { number: 4, code: "1004" },
      { number: 5, code: "1005" },
      { number: 6, code: "1006" },
      { number: 7, code: "1007" },
      { number: 8, code: "1008" },
      { number: 9, code: "" },
      { number: 10, code: "" },
      { number: 11, code: "" },
    ]);

    // Deterministic RNG that first attempts a colliding code ("1004") before picking unique ones
    const candidates = [1004, 9109, 9109, 9110, 9111];
    let pickIdx = 0;
    const deterministicPick = () => candidates[pickIdx++] ?? 9999;

    const first = await syncTeamsOnImport(client, cfg, hashCode, compareCode, {
      randomIntFn: deterministicPick,
    });

    // Teams 1..8 untouched (hashes + names preserved identically)
    expect(updatedTeamNumbers).toEqual([9, 10, 11]);
    expect(dbTeams.slice(0, 8).map((t) => t.code_hash)).toEqual(beforeHashes1to8);
    expect(dbTeams[0].name).toBe("Team1");

    // Teams 9..11 provisioned with unique non-colliding 4-digit codes
    expect(first.stats).toEqual({
      table: "teams",
      inserted: 0,
      updated: 3,
      preserved: 8,
    });
    expect(first.provisionedTeams).toEqual([
      { teamNumber: 9, teamName: "Team 9", value: "9109", generated: true },
      { teamNumber: 10, teamName: "Team 10", value: "9110", generated: true },
      { teamNumber: 11, teamName: "Team 11", value: "9111", generated: true },
    ]);
    expect(dbTeams.slice(8).map((t) => t.code_hash)).toEqual([
      "hash:9109",
      "hash:9110",
      "hash:9111",
    ]);

    // Re-running import is 100% idempotent
    updatedTeamNumbers.length = 0;
    hashCode.mockClear();
    const second = await syncTeamsOnImport(client, cfg, hashCode, compareCode);
    expect(updatedTeamNumbers).toEqual([]);
    expect(hashCode).not.toHaveBeenCalled();
    expect(second.stats).toEqual({
      table: "teams",
      inserted: 0,
      updated: 0,
      preserved: 11,
    });
    expect(second.provisionedTeams).toEqual([]);
  });

  it("syncSettingsOnImport and syncExtraTimeTiersOnImport update existing slot price and tier costs in Postgres", async () => {
    const dbSettings = new Map<string, unknown>([
      [
        "config:offers",
        {
          presentation_slot: { price: 45 },
          extra_time: {
            tiers: [
              { added_seconds: 30, total_cost: 10 },
              { added_seconds: 60, total_cost: 22 },
              { added_seconds: 90, total_cost: 36 },
              { added_seconds: 120, total_cost: 52 },
            ],
          },
        },
      ],
    ]);
    let dbTiers: Array<{ added_seconds: number; total_cost: number }> = [
      { added_seconds: 30, total_cost: 10 },
      { added_seconds: 60, total_cost: 22 },
      { added_seconds: 90, total_cost: 36 },
      { added_seconds: 120, total_cost: 52 },
    ];

    const client: ImportQueryClient = {
      async query<R = Record<string, unknown>>(sql: string, params?: unknown[]) {
        if (sql.includes("INSERT INTO settings")) {
          const key = String(params?.[0]);
          const val = JSON.parse(String(params?.[1])) as unknown;
          const inserted = !dbSettings.has(key);
          dbSettings.set(key, val);
          return { rows: [{ inserted }] as unknown as R[], rowCount: 1 };
        }
        if (sql.includes("DELETE FROM extra_time_tiers")) {
          const keep = new Set((params?.[0] as number[]) ?? []);
          dbTiers = dbTiers.filter((t) => keep.has(t.added_seconds));
          return { rows: [] as R[], rowCount: 0 };
        }
        if (sql.includes("INSERT INTO extra_time_tiers")) {
          const sec = Number(params?.[0]);
          const cost = Number(params?.[1]);
          const existing = dbTiers.find((t) => t.added_seconds === sec);
          if (existing) {
            existing.total_cost = cost;
            return { rows: [{ inserted: false }] as unknown as R[], rowCount: 1 };
          }
          dbTiers.push({ added_seconds: sec, total_cost: cost });
          return { rows: [{ inserted: true }] as unknown as R[], rowCount: 1 };
        }
        return { rows: [] as R[], rowCount: 0 };
      },
    };

    const nextCfg = buildImportConfig([{ number: 1, code: "1111" }]);
    nextCfg.offers.presentation_slot.price = 25;
    nextCfg.offers.extra_time.tiers = [
      { added_seconds: 30, total_cost: 12 },
      { added_seconds: 60, total_cost: 17 },
      { added_seconds: 90, total_cost: 20 },
      { added_seconds: 120, total_cost: 25 },
    ];

    const settingsStats = await syncSettingsOnImport(client, nextCfg);
    const tiersStats = await syncExtraTimeTiersOnImport(client, nextCfg);

    expect(settingsStats.updated).toBe(1);
    expect(settingsStats.inserted).toBe(4);
    expect(
      (dbSettings.get("config:offers") as { presentation_slot: { price: number } })
        .presentation_slot.price,
    ).toBe(25);
    expect(tiersStats).toEqual({
      table: "extra_time_tiers",
      inserted: 0,
      updated: 4,
      preserved: 0,
    });
    expect(dbTiers).toEqual([
      { added_seconds: 30, total_cost: 12 },
      { added_seconds: 60, total_cost: 17 },
      { added_seconds: 90, total_cost: 20 },
      { added_seconds: 120, total_cost: 25 },
    ]);
  });

  it("getConfig reloads after invalidateConfigCache(), mtime change, or short TTL expiry", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hackpoints-cfg-"));
    const cfgPath = path.join(tmpDir, "config.json");
    const makeValidCfg = (slotPrice: number) => {
      const cfg = buildImportConfig([{ number: 1, code: "1111" }]);
      cfg.scoring.expected_max_total = 10;
      cfg.activities = [
        {
          id: "find_the_word",
          name: "Find the Word",
          order: 1,
          rule_type: "capped_counter",
          input_mode: "counter",
          min_points: 0,
          max_points: 10,
          params: {
            unit_label: "word",
            points_per_unit: 5,
            max_units: 2,
            cap_scope: "per_team",
            cap_points: 10,
            floor_points: 0,
          },
        },
      ];
      cfg.offers.presentation_slot.price = slotPrice;
      return cfg;
    };
    try {
      fs.writeFileSync(cfgPath, JSON.stringify(makeValidCfg(45)), "utf8");

      invalidateConfigCache();
      const t0 = 1_000_000;
      const first = getConfig({ configPath: cfgPath, nowMs: t0 });
      expect(first.offers.presentation_slot.price).toBe(45);

      // Update file on disk and verify mtime change reloads immediately
      fs.writeFileSync(cfgPath, JSON.stringify(makeValidCfg(25)), "utf8");
      const futureMtime = new Date(Date.now() + 10_000);
      fs.utimesSync(cfgPath, futureMtime, futureMtime);

      const onMtime = getConfig({ configPath: cfgPath, nowMs: t0 + 100 });
      expect(onMtime.offers.presentation_slot.price).toBe(25);

      // Update again without changing mtime to test TTL expiry & invalidateConfigCache
      const sameMtime = fs.statSync(cfgPath).mtime;
      fs.writeFileSync(cfgPath, JSON.stringify(makeValidCfg(33)), "utf8");
      fs.utimesSync(cfgPath, sameMtime, sameMtime);

      // Still cached within TTL when mtime unchanged
      expect(
        getConfig({ configPath: cfgPath, nowMs: t0 + 200 }).offers
          .presentation_slot.price,
      ).toBe(25);

      // Reloads once TTL elapses
      expect(
        getConfig({
          configPath: cfgPath,
          nowMs: t0 + 200 + CONFIG_CACHE_TTL_MS + 1,
        }).offers.presentation_slot.price,
      ).toBe(33);

      invalidateConfigCache();
      expect(
        getConfig({ configPath: cfgPath, nowMs: t0 + 200 }).offers
          .presentation_slot.price,
      ).toBe(33);
    } finally {
      invalidateConfigCache();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("compareOfferPrices detects matching prices and flags slot or tier mismatches", () => {
    const configTiers = [
      { added_seconds: 30, total_cost: 12 },
      { added_seconds: 60, total_cost: 17 },
      { added_seconds: 90, total_cost: 20 },
      { added_seconds: 120, total_cost: 25 },
    ];

    const matching = compareOfferPrices({
      configSlotPrice: 25,
      configTiers,
      dbSettingsOffers: {
        presentation_slot: { price: 25 },
        extra_time: { tiers: configTiers },
      },
      dbTiers: configTiers,
    });
    expect(matching.ok).toBe(true);
    expect(formatPriceComparisonReport(matching)).toContain(
      "OK: config.json and database offer prices match.",
    );

    const mismatched = compareOfferPrices({
      configSlotPrice: 25,
      configTiers,
      dbSettingsOffers: {
        presentation_slot: { price: 45 },
        extra_time: { tiers: configTiers },
      },
      dbTiers: [
        { added_seconds: 30, total_cost: 10 },
        { added_seconds: 60, total_cost: 17 },
        { added_seconds: 90, total_cost: 20 },
        { added_seconds: 120, total_cost: 25 },
      ],
    });
    expect(mismatched.ok).toBe(false);
    const report = formatPriceComparisonReport(mismatched);
    expect(report).toContain("45 HP");
    expect(report).toContain("25 HP");
    expect(report).toContain("MISMATCH");
  });
});
