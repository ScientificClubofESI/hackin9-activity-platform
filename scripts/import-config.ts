import path from "node:path";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import { Client } from "pg";
import { loadConfigFromFile } from "../src/lib/config/parse";
import { computeActivityBounds } from "../src/lib/rules";
import { invalidateOrganizersCache } from "../src/lib/activities/organizersCache";
import { invalidateScoreCaches } from "../src/lib/cache/serverCache";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

const BCRYPT_ROUNDS = 10;

interface TableStats {
  table: string;
  inserted: number;
  updated: number;
  preserved: number;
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
  console.log(
    `Config valid (${config.settings.event_name}): ${config.teams.length} teams, ${config.activities.length} activities, ${config.organizers.length} organizers.`,
  );

  // Hash access codes before opening DB writes (never store plaintext codes)
  const techCodeHash = await bcrypt.hash(config.technical_team.code, BCRYPT_ROUNDS);
  const teamHashes = new Map<number, string>();
  for (const team of config.teams) {
    teamHashes.set(team.number, await bcrypt.hash(team.code, BCRYPT_ROUNDS));
  }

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

    // 2. technical_access (update code_hash only; preserve failed_attempts & locked_until)
    const techRes = await client.query<{ inserted: boolean }>(
      `INSERT INTO technical_access (id, code_hash)
       VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET code_hash = EXCLUDED.code_hash
       RETURNING (xmax = 0) AS inserted`,
      [techCodeHash],
    );
    stats.push({
      table: "technical_access",
      inserted: techRes.rows[0]?.inserted ? 1 : 0,
      updated: techRes.rows[0]?.inserted ? 0 : 1,
      preserved: 0,
    });

    // 3. organizers (insert missing only)
    let orgInserted = 0;
    let orgPreserved = 0;
    for (const name of config.organizers) {
      const res = await client.query(
        `INSERT INTO organizers (name)
         VALUES ($1)
         ON CONFLICT (name) DO NOTHING`,
        [name.trim()],
      );
      if ((res.rowCount ?? 0) > 0) orgInserted++;
      else orgPreserved++;
    }
    stats.push({
      table: "organizers",
      inserted: orgInserted,
      updated: 0,
      preserved: orgPreserved,
    });

    // 4. teams (upsert name & code_hash; preserve failed_attempts, locked_until, created_at)
    let teamsInserted = 0;
    let teamsUpdated = 0;
    for (const team of config.teams) {
      const res = await client.query<{ inserted: boolean }>(
        `INSERT INTO teams (number, name, code_hash)
         VALUES ($1, $2, $3)
         ON CONFLICT (number) DO UPDATE
           SET name = EXCLUDED.name,
               code_hash = EXCLUDED.code_hash
         RETURNING (xmax = 0) AS inserted`,
        [team.number, team.name.trim(), teamHashes.get(team.number)],
      );
      if (res.rows[0]?.inserted) teamsInserted++;
      else teamsUpdated++;
    }
    stats.push({
      table: "teams",
      inserted: teamsInserted,
      updated: teamsUpdated,
      preserved: 0,
    });

    // 5. members (insert missing only; preserve existing IDs for checkin_validations FKs)
    let membersInserted = 0;
    let membersPreserved = 0;
    for (const team of config.teams) {
      for (const memberName of team.members) {
        const res = await client.query(
          `INSERT INTO members (team_number, name)
           VALUES ($1, $2)
           ON CONFLICT (team_number, name) DO NOTHING`,
          [team.number, memberName.trim()],
        );
        if ((res.rowCount ?? 0) > 0) membersInserted++;
        else membersPreserved++;
      }
    }
    stats.push({
      table: "members",
      inserted: membersInserted,
      updated: 0,
      preserved: membersPreserved,
    });

    // 6. activities (compute min_points/max_points from params; preserve status & finished_at)
    let actInserted = 0;
    let actUpdated = 0;
    for (const act of config.activities) {
      const bounds =
        act.rule_type === "member_validation"
          ? computeActivityBounds("member_validation", act.params)
          : act.rule_type === "letters_words_counter"
            ? computeActivityBounds("letters_words_counter", act.params)
            : act.rule_type === "ranking"
              ? computeActivityBounds("ranking", act.params)
              : computeActivityBounds("capped_counter", act.params, {
                  teamCount: config.teams.length,
                });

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
      if (res.rows[0]?.inserted) actInserted++;
      else actUpdated++;
    }
    stats.push({
      table: "activities",
      inserted: actInserted,
      updated: actUpdated,
      preserved: 0,
    });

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
      invalidateScoreCaches();
      console.log("\nImport committed successfully.");
    }

    // Read post-import counts (reflects persisted state)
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

main().catch((err) => {
  console.error("IMPORT FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
