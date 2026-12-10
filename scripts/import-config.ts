import { pathToFileURL } from "node:url";
import path from "node:path";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import { Client } from "pg";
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

/**
 * Synchronizes `teams` rows cleanly during import:
 * - Inserts missing teams using their explicit config name or `{number}` placeholder.
 * - On re-import, NEVER overwrites a team name already chosen by the team (`!isDefaultTeamName`).
 * - Updates `teams.name` ONLY when the DB name is still the default placeholder.
 * - Never touches `code_hash` of existing teams unless `bcrypt.compare(configCode, existingHash)` is false.
 * - Never modifies `failed_attempts`, `locked_until`, or `created_at`.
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
): Promise<{
  stats: TableStats;
  teamStatuses: Array<{ number: number; name: string; unnamed: boolean }>;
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

  let inserted = 0;
  let updated = 0;
  let preserved = 0;

  for (const team of config.teams) {
    const existing = existingByNumber.get(team.number);
    const targetName = resolveConfigTeamName(team, template);

    if (!existing) {
      const codeHash = await hashCode(team.code);
      await client.query(
        `INSERT INTO teams (number, name, code_hash)
         VALUES ($1, $2, $3)`,
        [team.number, targetName, codeHash],
      );
      inserted++;
      continue;
    }

    const dbIsPlaceholder = isDefaultTeamName(
      { number: Number(existing.number), name: existing.name },
      template,
    );
    const nextName = dbIsPlaceholder ? targetName : existing.name;
    const nameChanged = dbIsPlaceholder && nextName !== existing.name;

    const codeMatches = await compareCode(team.code, existing.code_hash);
    if (!nameChanged && codeMatches) {
      preserved++;
      continue;
    }

    const nextHash = codeMatches ? existing.code_hash : await hashCode(team.code);
    await client.query(
      `UPDATE teams
       SET name = $2,
           code_hash = $3
       WHERE number = $1`,
      [team.number, nextName, nextHash],
    );
    updated++;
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
  };
}

function parseArgs(argv: string[]): { dryRun: boolean; configPath: string } {
  let dryRun = false;
  let configPath = path.resolve(process.cwd(), "config.json");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--config" && argv[i + 1]) {
      configPath = path.resolve(process.cwd(), argv[i + 1]);
      i++;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: npm run import:config [-- --dry-run] [-- --config path/to/config.json]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { dryRun, configPath };
}

async function main(): Promise<void> {
  const { dryRun, configPath } = parseArgs(process.argv.slice(2));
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
    stats.push({
      table: "settings",
      inserted: settingsInserted,
      updated: settingsUpdated,
      preserved: 0,
    });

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

    // 4. teams (fill placeholders cleanly, preserve chosen names & unchanged code hashes)
    const { stats: teamStats, teamStatuses } = await syncTeamsOnImport(
      client,
      config,
    );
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
    let tiersInserted = 0;
    let tiersUpdated = 0;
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
    stats.push({
      table: "extra_time_tiers",
      inserted: tiersInserted,
      updated: tiersUpdated,
      preserved: 0,
    });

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
      invalidateOrganizersCache();
      invalidateAllTeamCaches();
      console.log("\nImport committed successfully.");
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
