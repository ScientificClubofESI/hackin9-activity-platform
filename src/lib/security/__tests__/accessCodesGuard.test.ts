import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";
import { afterEach, describe, expect, it } from "vitest";
import type { HackinConfig } from "@/lib/config/schema";
import { runRepoSecretsGuard } from "@/lib/security/secretsGuard";
import {
  buildAccessCardsHtml,
  buildAccessCodesCsv,
  formatExportConsoleSummary,
  parseExportCodesArgs,
  runAccessCodesExport,
  type AccessExportDeps,
} from "../../../../scripts/export-access-codes";

function buildFakeConfig(): HackinConfig {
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
      teams: { default_name_template: "Team {number}" },
      modules: { points: true, evaluation: true },
    },
    access: {
      code_length: 4,
      max_failed_attempts: 5,
      lockout_minutes: 10,
      session_duration_hours: 72,
    },
    technical_team: { code: "FAKE-TECH-9999" },
    organizers: ["organizer1"],
    teams: [
      { number: 1, name: "Pioneers", code: "9101", members: [] },
      { number: 2, name: "فريق النور", code: "9202", members: [] },
      { number: 3, name: 'Team "Gamma"', code: "9303", members: [] },
    ],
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
        slots: [
          { number: 1, start_time: "10:00" },
          { number: 2, start_time: "10:15" },
          { number: 3, start_time: "10:30" },
        ],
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

const tempDirs: string[] = [];

function createTempWorkspace(): string {
  const dir = path.join(
    os.tmpdir(),
    `hackpoints-export-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("export-access-codes CLI, CSV, HTML & safety verification", () => {
  it("refuses to confirm when --confirm is missing", () => {
    const parsed = parseExportCodesArgs([]);
    expect(parsed.confirmed).toBe(false);
    expect(parsed.help).toBe(false);

    const confirmed = parseExportCodesArgs(["--confirm"]);
    expect(confirmed.confirmed).toBe(true);
  });

  it("refuses to export before accessing DB or writing files when output paths are not git-ignored", async () => {
    const tmpDir = createTempWorkspace();
    let fetchedDb = false;

    const deps: AccessExportDeps = {
      cwd: tmpDir,
      now: () => new Date("2026-12-09T11:30:00.000Z"),
      loadConfig: buildFakeConfig,
      fetchDbAuthState: async () => {
        fetchedDb = true;
        return { teams: [], technical: null };
      },
      compareCode: (p, h) => bcrypt.compare(p, h),
      isPathGitIgnored: () => false,
      loadBrandLogoDataUri: () => null,
    };

    await expect(runAccessCodesExport(deps)).rejects.toThrow(
      /not covered by \.gitignore/i,
    );
    expect(fetchedDb).toBe(false);
    expect(existsSync(path.join(tmpDir, "backups"))).toBe(false);
  });

  it("verifies hashes against fake DB rows (verified, MISMATCH, missing in database), generates UTF-8 BOM CSV + printable Arabic-safe A4 HTML, and never leaks codes in console summary", async () => {
    const tmpDir = createTempWorkspace();
    const cfg = buildFakeConfig();

    const hashTeam1 = await bcrypt.hash("9101", 4);
    const wrongHashTeam2 = await bcrypt.hash("0000", 4);
    const hashTech = await bcrypt.hash("FAKE-TECH-9999", 4);

    const deps: AccessExportDeps = {
      cwd: tmpDir,
      now: () => new Date("2026-12-09T11:45:00.000Z"),
      loadConfig: () => cfg,
      fetchDbAuthState: async () => ({
        teams: [
          { number: 1, name: "Pioneers DB", code_hash: hashTeam1 },
          { number: 2, name: "فريق النور", code_hash: wrongHashTeam2 },
          // Team 3 intentionally absent -> missing in database
        ],
        technical: { id: 1, code_hash: hashTech },
      }),
      compareCode: (plain, hash) => bcrypt.compare(plain, hash),
      isPathGitIgnored: () => true,
      loadBrandLogoDataUri: () => "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    };

    const report = await runAccessCodesExport(deps);

    expect(report.verifiedCount).toBe(2); // Team 1 + Technical Team
    expect(report.mismatchTeamNumbers).toEqual([2]);
    expect(report.missingTeamNumbers).toEqual([3]);
    expect(report.techRow.status).toBe("verified");
    expect(report.teamRows).toEqual([
      { teamNumber: 1, teamName: "Pioneers DB", accessCode: "9101", status: "verified" },
      { teamNumber: 2, teamName: "فريق النور", accessCode: "9202", status: "MISMATCH" },
      {
        teamNumber: 3,
        teamName: 'Team "Gamma"',
        accessCode: "9303",
        status: "missing in database",
      },
    ]);

    // Check UTF-8 BOM CSV contents
    const csvRaw = readFileSync(report.csvPath, "utf8");
    expect(csvRaw.startsWith("\uFEFF")).toBe(true);
    expect(csvRaw).toContain("team_number,team_name,access_code,status");
    expect(csvRaw).toContain("1,Pioneers DB,9101,verified");
    expect(csvRaw).toContain("2,فريق النور,9202,MISMATCH");
    expect(csvRaw).toContain('3,"Team ""Gamma""",9303,missing in database');
    expect(csvRaw).toContain("TECH,Technical Team,FAKE-TECH-9999,verified");

    // Check printable A4 HTML contents
    const htmlRaw = readFileSync(report.htmlPath, "utf8");
    expect(htmlRaw).toContain("@page");
    expect(htmlRaw).toContain("size: A4 portrait");
    expect(htmlRaw).toContain("Confidential. Print, hand out, then destroy.");
    expect(htmlRaw).toContain("ORGANIZERS ONLY");
    expect(htmlRaw).toContain('dir="auto">فريق النور');
    expect(htmlRaw).toContain("Team #1");
    expect(htmlRaw).toContain("9101");
    expect(htmlRaw).toContain("FAKE-TECH-9999");

    // Check console summary NEVER contains any access code
    const summary = formatExportConsoleSummary(report, tmpDir);
    expect(summary).toContain("Teams exported: 3 (+ 1 Technical Team = 4 total)");
    expect(summary).toContain("Verified: 2/4");
    expect(summary).toContain("Mismatches: 1");
    expect(summary).toContain("Mismatch team numbers: 2");
    expect(summary).toContain("Missing in database: 1");
    expect(summary).toContain("Missing team numbers in database: 3");
    expect(summary).toContain("CONFIDENTIAL:");

    for (const secret of ["9101", "9202", "9303", "FAKE-TECH-9999"]) {
      expect(summary).not.toContain(secret);
    }
  });

  it("format helpers support large rosters paginated 8 cards per A4 page", () => {
    const teamRows = Array.from({ length: 10 }, (_, idx) => ({
      teamNumber: idx + 1,
      teamName: `Team ${idx + 1}`,
      accessCode: String(1000 + idx),
      status: "verified" as const,
    }));
    const html = buildAccessCardsHtml({
      eventName: "HackIn9",
      generatedAtIso: "2026-12-09T11:45:00.000Z",
      logoDataUri: null,
      teamRows,
      techRow: {
        label: "Technical Team",
        accessCode: "FAKE99",
        status: "verified",
      },
    });
    // 10 teams => 8 on page 1, 2 on page 2, 1 organizers-only card on page 3 = 3 sheets
    expect(html.match(/<section class="sheet/g)?.length).toBe(3);

    const csv = buildAccessCodesCsv(teamRows, {
      label: "Technical Team",
      accessCode: "FAKE99",
      status: "verified",
    });
    expect(csv.split("\r\n").length).toBeGreaterThanOrEqual(12);
  });

  it("supports subset 3-team exports (Teams 9..11 only) without a Technical Team row or extra sheet", () => {
    const subsetRows = [
      { teamNumber: 9, teamName: "Team 9", accessCode: "9109", status: "verified" as const },
      { teamNumber: 10, teamName: "Team 10", accessCode: "9110", status: "verified" as const },
      { teamNumber: 11, teamName: "Team 11", accessCode: "9111", status: "verified" as const },
    ];

    const csv = buildAccessCodesCsv(subsetRows, null);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("9,Team 9,9109,verified");
    expect(csv).toContain("10,Team 10,9110,verified");
    expect(csv).toContain("11,Team 11,9111,verified");
    expect(csv).not.toContain("TECH,");

    const html = buildAccessCardsHtml({
      eventName: "HackIn9",
      generatedAtIso: "2026-12-11T10:00:00.000Z",
      logoDataUri: null,
      teamRows: subsetRows,
      techRow: null,
    });
    expect(html.match(/<section class="sheet/g)?.length).toBe(1);
    expect(html).toContain('class="sheet sheet-last"');
    expect(html.match(/<article class="card"/g)?.length).toBe(3);
    expect(html).not.toContain("ORGANIZERS ONLY");
    expect(html).toContain("Team #9");
    expect(html).toContain("Team #10");
    expect(html).toContain("Team #11");
  });
});

describe("Repo secrets safety guard", () => {
  it("passes cleanly on the repository (gitignore coverage, no secret logs, no secret leaks in docs)", () => {
    const result = runRepoSecretsGuard();
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("fails if exported filenames or backups folder are missing from .gitignore or if code logs secret variables", () => {
    const missingIgnore = runRepoSecretsGuard({
      gitignoreContent: ".env.local\nconfig.json\n",
      skipGitCheckIgnore: true,
      customSourceEntries: [],
    });
    expect(missingIgnore.ok).toBe(false);
    expect(missingIgnore.errors.join("\n")).toContain("/backups");
    expect(missingIgnore.errors.join("\n")).toContain("access-codes.csv");
    expect(missingIgnore.errors.join("\n")).toContain("access-cards.html");

    const leakySource = runRepoSecretsGuard({
      gitignoreContent:
        "/backups\naccess-codes.csv\naccess-cards.html\n.env.local\nconfig.json\n",
      skipGitCheckIgnore: true,
      customSourceEntries: [
        {
          relativePath: "scripts/leaky.ts",
          content: `console.log("Team code:", team.code);`,
        },
      ],
    });
    expect(leakySource.ok).toBe(false);
    expect(leakySource.errors[0]).toContain("scripts/leaky.ts");
  });
});
