import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { HackinConfig } from "@/lib/config/schema";
import { syncTeamsOnImport, type ImportQueryClient } from "../../../../scripts/import-config";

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
            row.name = String(params?.[1]);
            row.code_hash = String(params?.[2]);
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
});
