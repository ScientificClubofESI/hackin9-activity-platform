import { randomInt } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import { Client } from "pg";
import {
  buildAccessCardsHtml,
  buildAccessCodesCsv,
  checkGitIgnored,
  loadDefaultLogoDataUri,
} from "./export-access-codes";
import { loadConfigFromFile } from "../src/lib/config/parse";
import {
  getConfiguredTeamCount,
  resolveConfigTeamName,
  type HackinConfig,
} from "../src/lib/config/schema";
import {
  formatDefaultTeamName,
  isDefaultTeamName,
} from "../src/lib/formatters";
import { computeBoundsForRule, isCustomActivityRecord } from "../src/lib/activities/customValidation";
import type { RuleParamsByType } from "../src/lib/rules";
import { invalidateOrganizersCache } from "../src/lib/activities/organizersCache";
import { validateTechnicalPasswordPolicy } from "../src/lib/auth/technicalPassword";
import { invalidateAllTeamCaches } from "../src/lib/cache/serverCache";
import { invalidateConfigCache } from "../src/lib/config/loader";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const BCRYPT_ROUNDS = 10;

interface TableStats {
  table: string;
  inserted: number;
  updated: number;
  preserved: number;
}

export interface ImportQueryClient {
  query: <R = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: R[]; rowCount: number | null }>;
}

export async function syncSettingsOnImport(
  client: ImportQueryClient,
  config: HackinConfig,
): Promise<TableStats> {
  const configSettingsEntries: Array<[string, unknown]> = [
    ["config:settings", config.settings],
    ["config:access", config.access],
    ["config:scoring", config.scoring],
    ["config:offers", config.offers],
    ["config:evaluation", config.evaluation],
  ];
  let settingsInserted = 0;
  let settingsUpdated = 0;
  for (const [key, value] of configSettingsEntries) {
    const res = await client.query<{ inserted: boolean }>(
      `INSERT INTO settings (key, value)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
       RETURNING (xmax = 0) AS inserted`,
      [key, JSON.stringify(value)],
    );
    if (res.rows[0]?.inserted) settingsInserted++;
    else settingsUpdated++;
  }
  return {
    table: "settings",
    inserted: settingsInserted,
    updated: settingsUpdated,
    preserved: 0,
  };
}

export async function syncExtraTimeTiersOnImport(
  client: ImportQueryClient,
  config: HackinConfig,
): Promise<TableStats> {
  let tiersInserted = 0;
  let tiersUpdated = 0;
  const configuredSeconds = config.offers.extra_time.tiers.map(
    (t) => t.added_seconds,
  );
  await client.query(
    `DELETE FROM extra_time_tiers
     WHERE NOT (added_seconds = ANY($1::int[]))`,
    [configuredSeconds],
  );
  for (const tier of config.offers.extra_time.tiers) {
    const res = await client.query<{ inserted: boolean }>(
      `INSERT INTO extra_time_tiers (added_seconds, total_cost)
       VALUES ($1, $2)
       ON CONFLICT (added_seconds) DO UPDATE
         SET total_cost = EXCLUDED.total_cost
       RETURNING (xmax = 0) AS inserted`,
      [tier.added_seconds, tier.total_cost],
    );
    if (res.rows[0]?.inserted) tiersInserted++;
    else tiersUpdated++;
  }
  return {
    table: "extra_time_tiers",
    inserted: tiersInserted,
    updated: tiersUpdated,
    preserved: 0,
  };
}

export async function syncOrganizersOnImport(
  client: ImportQueryClient,
  config: HackinConfig,
): Promise<TableStats> {
  const existingRes = await client.query<{ name: string }>(
    `SELECT name FROM organizers`,
  );
  const existingLower = new Set(
    existingRes.rows.map((r) => r.name.trim().toLowerCase()),
  );
  const orgPreserved = existingRes.rows.length;
  let orgInserted = 0;

  for (const rawName of config.organizers) {
    const trimmed = rawName.trim();
    if (!trimmed) continue;
    if (existingLower.has(trimmed.toLowerCase())) {
      continue;
    }

    const res = await client.query(
      `INSERT INTO organizers (name)
       VALUES ($1)
       ON CONFLICT (name) DO NOTHING`,
      [trimmed],
    );
    if ((res.rowCount ?? 0) > 0) {
      orgInserted++;
      existingLower.add(trimmed.toLowerCase());
    }
  }

  return {
    table: "organizers",
    inserted: orgInserted,
    updated: 0,
    preserved: orgPreserved,
  };
}

/**
 * Synchronizes `members` cleanly during import without EVER deleting or overwriting
 * platform-managed members in Postgres (preserving member IDs for checkin_validations FKs
 * even when config teams omit static `members` lists).
 */
export async function syncMembersOnImport(
  client: ImportQueryClient,
  config: HackinConfig,
): Promise<TableStats> {
  const existingRes = await client.query<{
    team_number: number | string;
    name: string;
  }>(`SELECT team_number, name FROM members`);
  const existingKeys = new Set(
    existingRes.rows.map(
      (r) => `${Number(r.team_number)}:${r.name.trim().toLowerCase()}`,
    ),
  );
  const membersPreserved = existingRes.rows.length;
  let membersInserted = 0;

  for (const team of config.teams) {
    for (const rawMemberName of team.members ?? []) {
      const trimmed = rawMemberName.trim();
      if (!trimmed) continue;
      const key = `${team.number}:${trimmed.toLowerCase()}`;
      if (existingKeys.has(key)) {
        continue;
      }

      const res = await client.query(
        `INSERT INTO members (team_number, name)
         VALUES ($1, $2)
         ON CONFLICT (team_number, name) DO NOTHING`,
        [team.number, trimmed],
      );
      if ((res.rowCount ?? 0) > 0) {
        membersInserted++;
        existingKeys.add(key);
      }
    }
  }

  return {
    table: "members",
    inserted: membersInserted,
    updated: 0,
    preserved: membersPreserved,
  };
}

export async function syncActivitiesOnImport(
  client: ImportQueryClient,
  config: HackinConfig,
): Promise<TableStats> {
  const existingRes = await client.query<{ id: string; params: unknown }>(
    `SELECT id, params FROM activities`,
  );
  const customIds = new Set<string>();
  for (const row of existingRes.rows) {
    if (isCustomActivityRecord(row.id, row.params)) {
      customIds.add(row.id);
    }
  }

  let actInserted = 0;
  let actUpdated = 0;
  const actPreserved = customIds.size;

  for (const act of config.activities) {
    if (customIds.has(act.id)) {
      continue;
    }

    const bounds = computeBoundsForRule(
      act.rule_type,
      act.params as RuleParamsByType[typeof act.rule_type],
      { teamCount: getConfiguredTeamCount(config) },
    );

    const res = await client.query<{ inserted: boolean }>(
      `INSERT INTO activities (
         id, name, sort_order, rule_type, input_mode, params, min_points, max_points
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (id) DO UPDATE
         SET name = EXCLUDED.name,
             sort_order = EXCLUDED.sort_order,
             rule_type = EXCLUDED.rule_type,
             input_mode = EXCLUDED.input_mode,
             params = EXCLUDED.params,
             min_points = EXCLUDED.min_points,
             max_points = EXCLUDED.max_points
         WHERE activities.id NOT LIKE 'custom\\_%' ESCAPE '\\'
           AND COALESCE((activities.params->>'custom')::boolean, false) = false
       RETURNING (xmax = 0) AS inserted`,
      [
        act.id,
        act.name.trim(),
        act.order,
        act.rule_type,
        act.input_mode,
        JSON.stringify(act.params),
        bounds.min_points,
        bounds.max_points,
      ],
    );
    if ((res.rowCount ?? 0) === 0) continue;
    if (res.rows[0]?.inserted) actInserted++;
    else actUpdated++;
  }

  return {
    table: "activities",
    inserted: actInserted,
    updated: actUpdated,
    preserved: actPreserved,
  };
}

export interface ProvisionedTeamEntry {
  teamNumber: number;
  teamName: string;
  value: string;
  generated: boolean;
}

export function isUnsetCodeHash(hash: string | null | undefined): boolean {
  const trimmed = hash?.trim();
  return !trimmed || trimmed.toUpperCase() === "UNSET";
}

export async function generateUniqueNumericCode(input: {
  codeLength: number;
  usedValues: Set<string>;
  existingHashes: string[];
  compareCode: (plain: string, hash: string) => Promise<boolean>;
  randomIntFn?: (min: number, max: number) => number;
}): Promise<string> {
  const length = Math.max(4, input.codeLength);
  const minVal = 10 ** (length - 1);
  const maxVal = 10 ** length;
  const pick = input.randomIntFn ?? randomInt;

  for (let attempt = 0; attempt < 500; attempt++) {
    const candidate = String(pick(minVal, maxVal));
    if (input.usedValues.has(candidate)) continue;

    let collidesWithHash = false;
    for (const h of input.existingHashes) {
      if (isUnsetCodeHash(h)) continue;
      if (await input.compareCode(candidate, h)) {
        collidesWithHash = true;
        break;
      }
    }
    if (collidesWithHash) continue;

    input.usedValues.add(candidate);
    return candidate;
  }

  throw new Error("Unable to generate a unique non-colliding team access code.");
}

/**
 * Synchronizes `teams` rows safely during import:
 * - Inserts missing teams (generating unique numeric codes if missing in config.json).
 * - Preserves existing teams whose `code_hash` is ALREADY set (`!== 'UNSET'`), NEVER
 *   overwriting their existing `code_hash`, custom name, failed_attempts, locked_until, or points.
 * - Only generates/writes `code_hash` for existing rows when `code_hash` is `'UNSET'` or blank.
 * - Idempotent across repeated runs: once every team has a set hash, re-running changes nothing.
 */
export async function syncTeamsOnImport(
  client: ImportQueryClient,
  config: HackinConfig,
  hashCode: (plain: string) => Promise<string> = (plain) =>
    bcrypt.hash(plain, BCRYPT_ROUNDS),
  compareCode: (plain: string, hash: string) => Promise<boolean> = (
    plain,
    hash,
  ) => bcrypt.compare(plain, hash),
  options?: {
    regenerateUnset?: boolean;
    randomIntFn?: (min: number, max: number) => number;
  },
): Promise<{
  stats: TableStats;
  teamStatuses: Array<{ number: number; name: string; unnamed: boolean }>;
  provisionedTeams: ProvisionedTeamEntry[];
}> {
  const template = config.settings.teams.default_name_template;
  const existingRes = await client.query<{
    number: number;
    name: string;
    code_hash: string;
  }>(`SELECT number, name, code_hash FROM teams ORDER BY number ASC`);

  const existingByNumber = new Map<
    number,
    { number: number; name: string; code_hash: string }
  >(existingRes.rows.map((r) => [Number(r.number), r]));

  const existingHashes = existingRes.rows
    .map((r) => r.code_hash)
    .filter((h) => !isUnsetCodeHash(h));

  // Track existing codes in config for non-UNSET teams so generated codes never collide.
  const usedValues = new Set<string>();
  for (const cfgTeam of config.teams) {
    const existingRow = existingByNumber.get(cfgTeam.number);
    const shouldRegen =
      Boolean(options?.regenerateUnset) &&
      (!existingRow || isUnsetCodeHash(existingRow.code_hash));
    const trimmed = cfgTeam.code.trim();
    if (trimmed && !shouldRegen) {
      usedValues.add(trimmed);
    }
  }

  let inserted = 0;
  let updated = 0;
  let preserved = 0;
  const provisionedTeams: ProvisionedTeamEntry[] = [];

  for (const team of config.teams) {
    const existing = existingByNumber.get(team.number);
    const targetName = resolveConfigTeamName(team, template);
    const configuredSecret = team.code.trim();

    if (!existing) {
      const mustGenerate = !configuredSecret || Boolean(options?.regenerateUnset);
      const valueToHash = mustGenerate
        ? await generateUniqueNumericCode({
            codeLength: config.access.code_length,
            usedValues,
            existingHashes,
            compareCode,
            randomIntFn: options?.randomIntFn,
          })
        : configuredSecret;
      const hashedValue = await hashCode(valueToHash);
      await client.query(
        `INSERT INTO teams (number, name, code_hash)
         VALUES ($1, $2, $3)`,
        [team.number, targetName, hashedValue],
      );
      inserted++;
      provisionedTeams.push({
        teamNumber: team.number,
        teamName: targetName,
        value: valueToHash,
        generated: mustGenerate,
      });
      continue;
    }

    const dbIsPlaceholder = isDefaultTeamName(
      { number: Number(existing.number), name: existing.name },
      template,
    );
    const hasExplicitConfigName = Boolean(team.name?.trim());
    const nextName =
      dbIsPlaceholder && hasExplicitConfigName ? targetName : existing.name;
    const nameChanged = nextName !== existing.name;
    const needsSecret = isUnsetCodeHash(existing.code_hash);

    if (!needsSecret && !nameChanged) {
      preserved++;
      continue;
    }

    if (!needsSecret && nameChanged) {
      await client.query(
        `UPDATE teams
         SET name = $2
         WHERE number = $1`,
        [team.number, nextName],
      );
      updated++;
      continue;
    }

    // Existing row has code_hash = 'UNSET' (or empty): provision secret cleanly.
    const mustGenerate = !configuredSecret || Boolean(options?.regenerateUnset);
    const valueToHash = mustGenerate
      ? await generateUniqueNumericCode({
          codeLength: config.access.code_length,
          usedValues,
          existingHashes,
          compareCode,
          randomIntFn: options?.randomIntFn,
        })
      : configuredSecret;
    const hashedValue = await hashCode(valueToHash);

    if (nameChanged) {
      await client.query(
        `UPDATE teams
         SET name = $2,
             code_hash = $3
         WHERE number = $1`,
        [team.number, nextName, hashedValue],
      );
    } else {
      await client.query(
        `UPDATE teams
         SET code_hash = $2
         WHERE number = $1`,
        [team.number, hashedValue],
      );
    }
    updated++;
    provisionedTeams.push({
      teamNumber: team.number,
      teamName: nextName,
      value: valueToHash,
      generated: mustGenerate,
    });
  }

  const finalRes = await client.query<{ number: number; name: string }>(
    `SELECT number, name FROM teams ORDER BY number ASC`,
  );
  const teamStatuses = finalRes.rows.map((row) => {
    const num = Number(row.number);
    return {
      number: num,
      name: row.name,
      unnamed: isDefaultTeamName({ number: num, name: row.name }, template),
    };
  });

  return {
    stats: { table: "teams", inserted, updated, preserved },
    teamStatuses,
    provisionedTeams,
  };
}

function parseArgs(argv: string[]): {
  dryRun: boolean;
  configPath: string;
  exportProvisioned: boolean;
  regenerateUnset: boolean;
} {
  let dryRun = false;
  let exportProvisioned = false;
  let regenerateUnset = false;
  let configPath = path.resolve(process.cwd(), "config.json");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--export-provisioned") {
      exportProvisioned = true;
    } else if (arg === "--regenerate-unset") {
      regenerateUnset = true;
    } else if (arg === "--config" && argv[i + 1]) {
      configPath = path.resolve(process.cwd(), argv[i + 1]);
      i++;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npm run import:config [-- --dry-run] [-- --export-provisioned] [-- --regenerate-unset] [-- --config path/to/config.json]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { dryRun, configPath, exportProvisioned, regenerateUnset };
}

function updateLocalConfigWithProvisioned(
  configPath: string,
  provisioned: ProvisionedTeamEntry[],
): void {
  if (provisioned.length === 0 || !existsSync(configPath)) return;
  const raw = JSON.parse(readFileSync(configPath, "utf8")) as {
    teams?: Array<{ number: number; code?: string }>;
  };
  if (!Array.isArray(raw.teams)) return;
  const byNum = new Map(provisioned.map((p) => [p.teamNumber, p.value]));
  let dirty = false;
  for (const item of raw.teams) {
    const nextVal = byNum.get(item.number);
    if (nextVal && item.code !== nextVal) {
      item.code = nextVal;
      dirty = true;
    }
  }
  if (dirty) {
    writeFileSync(configPath, JSON.stringify(raw, null, 2) + "\n", "utf8");
  }
}

function writeProvisionedBackup(
  eventName: string,
  provisioned: ProvisionedTeamEntry[],
): string {
  const cwd = process.cwd();
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const sorted = [...provisioned].sort((a, b) => a.teamNumber - b.teamNumber);
  const label =
    sorted.length >= 2 &&
    sorted.every(
      (entry, idx) =>
        idx === 0 || entry.teamNumber === sorted[idx - 1].teamNumber + 1,
    )
      ? `${sorted[0].teamNumber}-${sorted[sorted.length - 1].teamNumber}`
      : sorted.map((entry) => entry.teamNumber).join("-");
  const outDir = path.resolve(cwd, "backups", `codes-${stamp}-teams-${label}`);
  const csvFile = path.join(outDir, "access-codes.csv");
  const htmlFile = path.join(outDir, "access-cards.html");

  const relDir = path.relative(cwd, outDir);
  if (
    relDir.startsWith("..") ||
    !checkGitIgnored(relDir, cwd) ||
    !checkGitIgnored(path.relative(cwd, csvFile), cwd) ||
    !checkGitIgnored(path.relative(cwd, htmlFile), cwd)
  ) {
    throw new Error(
      "Refusing to write provisioned backup: target folder is not git-ignored.",
    );
  }

  const rows = sorted.map((p) => ({
    teamNumber: p.teamNumber,
    teamName: p.teamName,
    accessCode: p.value,
    status: "verified" as const,
  }));

  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(outDir, 0o700);
  } catch {
    // Non-POSIX OS
  }

  const csvData = buildAccessCodesCsv(rows, null);
  const htmlData = buildAccessCardsHtml({
    eventName,
    generatedAtIso: now.toISOString(),
    logoDataUri: loadDefaultLogoDataUri(cwd),
    teamRows: rows,
    techRow: null,
  });

  writeFileSync(csvFile, csvData, { encoding: "utf8", mode: 0o600 });
  writeFileSync(htmlFile, htmlData, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(csvFile, 0o600);
    chmodSync(htmlFile, 0o600);
  } catch {
    // Non-POSIX OS
  }

  return path.relative(cwd, outDir);
}

async function main(): Promise<void> {
  const { dryRun, configPath, exportProvisioned, regenerateUnset } = parseArgs(
    process.argv.slice(2),
  );
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is missing in .env.local. Cannot connect to Postgres.",
    );
  }

  console.log(`Reading & validating config: ${configPath}`);
  const config = loadConfigFromFile(configPath);
  const template = config.settings.teams.default_name_template;
  const teamCount = getConfiguredTeamCount(config);
  console.log(
    `Config valid (${config.settings.event_name}): ${teamCount} teams, ${config.activities.length} activities, ${config.organizers.length} organizers.`,
  );

  // Prefer TECHNICAL_TEAM_PASSWORD env var if set; enforce strong 12+ char policy before hashing
  const rawTechPassword =
    process.env.TECHNICAL_TEAM_PASSWORD?.trim() || config.technical_team.code;
  const techPolicy = validateTechnicalPasswordPolicy(rawTechPassword);
  if (!techPolicy.ok) {
    throw new Error(`Invalid technical team password: ${techPolicy.error}`);
  }
  const techCodeHash = await bcrypt.hash(techPolicy.normalized, BCRYPT_ROUNDS);

  const client = new Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const stats: TableStats[] = [];

  try {
    await client.query("BEGIN");

    // 1. settings (upsert config:* sections; preserve operational keys)
    stats.push(await syncSettingsOnImport(client, config));

    // 2. technical_access (update code_hash only if changed; preserve failed_attempts & locked_until)
    const techExistingRes = await client.query<{ code_hash: string }>(
      `SELECT code_hash FROM technical_access WHERE id = 1 LIMIT 1`,
    );
    if (!techExistingRes.rows[0]) {
      await client.query(
        `INSERT INTO technical_access (id, code_hash) VALUES (1, $1)`,
        [techCodeHash],
      );
      stats.push({
        table: "technical_access",
        inserted: 1,
        updated: 0,
        preserved: 0,
      });
    } else if (
      await bcrypt.compare(
        techPolicy.normalized,
        techExistingRes.rows[0].code_hash,
      )
    ) {
      stats.push({
        table: "technical_access",
        inserted: 0,
        updated: 0,
        preserved: 1,
      });
    } else {
      await client.query(
        `UPDATE technical_access SET code_hash = $1 WHERE id = 1`,
        [techCodeHash],
      );
      stats.push({
        table: "technical_access",
        inserted: 0,
        updated: 1,
        preserved: 0,
      });
    }

    // 3. organizers (insert missing only; preserve platform-managed organizers)
    stats.push(await syncOrganizersOnImport(client, config));

    // 4. teams (preserve existing SET hashes & names; provision only missing/UNSET teams)
    const {
      stats: teamStats,
      teamStatuses,
      provisionedTeams,
    } = await syncTeamsOnImport(client, config, undefined, undefined, {
      regenerateUnset,
    });
    stats.push(teamStats);

    // 5. members (insert missing only; never delete or overwrite platform-managed members)
    stats.push(await syncMembersOnImport(client, config));

    // 6. activities (compute min_points/max_points from params; NEVER overwrite/delete custom activities)
    stats.push(await syncActivitiesOnImport(client, config));

    // 7. slots (upsert start_time; preserve team_number, origin, assigned_at)
    let slotsInserted = 0;
    let slotsUpdated = 0;
    for (const slot of config.offers.presentation_slot.slots) {
      const res = await client.query<{ inserted: boolean }>(
        `INSERT INTO slots (number, start_time)
         VALUES ($1, $2::time)
         ON CONFLICT (number) DO UPDATE
           SET start_time = EXCLUDED.start_time
         RETURNING (xmax = 0) AS inserted`,
        [slot.number, slot.start_time],
      );
      if (res.rows[0]?.inserted) slotsInserted++;
      else slotsUpdated++;
    }
    stats.push({
      table: "slots",
      inserted: slotsInserted,
      updated: slotsUpdated,
      preserved: 0,
    });

    // 8. extra_time_tiers
    stats.push(await syncExtraTimeTiersOnImport(client, config));

    // 9. presentations (seed one row per team; NEVER overwrite live state)
    let presInserted = 0;
    let presPreserved = 0;
    for (const team of config.teams) {
      const res = await client.query(
        `INSERT INTO presentations (team_number)
         VALUES ($1)
         ON CONFLICT (team_number) DO NOTHING`,
        [team.number],
      );
      if ((res.rowCount ?? 0) > 0) presInserted++;
      else presPreserved++;
    }
    stats.push({
      table: "presentations",
      inserted: presInserted,
      updated: 0,
      preserved: presPreserved,
    });

    if (dryRun) {
      await client.query("ROLLBACK");
      console.log("\n[DRY RUN] Transaction rolled back — no database changes written.");
    } else {
      await client.query("COMMIT");
      invalidateConfigCache();
      invalidateOrganizersCache();
      invalidateAllTeamCaches();
      console.log("\nImport committed successfully.");

      if (provisionedTeams.length > 0) {
        updateLocalConfigWithProvisioned(configPath, provisionedTeams);
        if (exportProvisioned) {
          const backupRelPath = writeProvisionedBackup(
            config.settings.event_name,
            provisionedTeams,
          );
          console.log(
            `Provisioned ${provisionedTeams.length} UNSET team(s) (${provisionedTeams.map((p) => p.teamNumber).join(", ")}) -> ${backupRelPath}`,
          );
        }
      }
    }

    const runtimeTables = [
      "point_movements",
      "evaluations",
      "checkin_validations",
      "activity_team_state",
    ];
    console.log("\n=== Import Summary ===");
    for (const s of stats) {
      const countRes = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${s.table}`,
      );
      const total = Number(countRes.rows[0]?.count ?? 0);
      console.log(
        `${s.table.padEnd(20)} inserted=${s.inserted} updated=${s.updated} preserved=${s.preserved} | total_in_db=${total}`,
      );
    }

    const unnamed = teamStatuses.filter((t) => t.unnamed);
    const named = teamStatuses.filter((t) => !t.unnamed);
    console.log("\n=== Team Naming Status ===");
    console.log(
      `named=${named.length} unnamed=${unnamed.length}${
        unnamed.length > 0
          ? ` | still_unnamed: ${unnamed
              .map((t) => formatDefaultTeamName(t.number, template))
              .join(", ")}`
          : " | all teams named"
      }`,
    );

    console.log("\n=== Preserved Runtime Tables (untouched) ===");
    for (const table of runtimeTables) {
      const countRes = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${table}`,
      );
      console.log(`${table.padEnd(20)} rows=${countRes.rows[0]?.count ?? "0"}`);
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

if (
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch((err) => {
    console.error("IMPORT FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
