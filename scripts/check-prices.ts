import path from "node:path";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { Client } from "pg";
import { loadConfigFromFile } from "../src/lib/config/parse";
import { resolveSlotPriceFromSettings } from "../src/lib/purchases/purchasesState";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

export interface TierCost {
  added_seconds: number;
  total_cost: number;
}

export interface PriceDiffRow {
  label: string;
  configValue: number | null;
  dbTableValue: number | null;
  dbSettingsValue?: number | null;
  matches: boolean;
}

export interface PriceComparisonResult {
  ok: boolean;
  rows: PriceDiffRow[];
}

export function extractSettingsOfferPrices(configOffersValue: unknown): {
  slotPrice: number | null;
  tiers: TierCost[];
} {
  let slotPrice: number | null = null;
  try {
    slotPrice = resolveSlotPriceFromSettings(configOffersValue);
  } catch {
    slotPrice = null;
  }

  const tiers: TierCost[] = [];
  if (
    configOffersValue &&
    typeof configOffersValue === "object" &&
    "extra_time" in configOffersValue
  ) {
    const et = (configOffersValue as { extra_time?: unknown }).extra_time;
    if (et && typeof et === "object" && "tiers" in et && Array.isArray((et as { tiers?: unknown }).tiers)) {
      for (const raw of (et as { tiers: unknown[] }).tiers) {
        if (raw && typeof raw === "object") {
          const sec = Number((raw as { added_seconds?: unknown }).added_seconds);
          const cost = Number((raw as { total_cost?: unknown }).total_cost);
          if (Number.isInteger(sec) && sec > 0 && Number.isInteger(cost) && cost > 0) {
            tiers.push({ added_seconds: sec, total_cost: cost });
          }
        }
      }
    }
  }

  return { slotPrice, tiers };
}

export function compareOfferPrices(input: {
  configSlotPrice: number;
  configTiers: TierCost[];
  dbSettingsOffers: unknown;
  dbTiers: TierCost[];
}): PriceComparisonResult {
  const settingsPrices = extractSettingsOfferPrices(input.dbSettingsOffers);

  const slotRow: PriceDiffRow = {
    label: "presentation_slot",
    configValue: input.configSlotPrice,
    dbTableValue: settingsPrices.slotPrice,
    matches:
      settingsPrices.slotPrice !== null &&
      input.configSlotPrice === settingsPrices.slotPrice,
  };

  const cfgBySec = new Map(
    input.configTiers.map((t) => [t.added_seconds, t.total_cost]),
  );
  const dbTableBySec = new Map(
    input.dbTiers.map((t) => [Number(t.added_seconds), Number(t.total_cost)]),
  );
  const dbSettingsBySec = new Map(
    settingsPrices.tiers.map((t) => [t.added_seconds, t.total_cost]),
  );

  const allSeconds = Array.from(
    new Set([
      ...cfgBySec.keys(),
      ...dbTableBySec.keys(),
      ...dbSettingsBySec.keys(),
    ]),
  ).sort((a, b) => a - b);

  const tierRows: PriceDiffRow[] = allSeconds.map((sec) => {
    const cfgVal = cfgBySec.get(sec) ?? null;
    const tableVal = dbTableBySec.get(sec) ?? null;
    const settingsVal = dbSettingsBySec.get(sec) ?? null;
    const matches =
      cfgVal !== null &&
      tableVal !== null &&
      settingsVal !== null &&
      cfgVal === tableVal &&
      cfgVal === settingsVal;
    return {
      label: `extra_time_${sec}s`,
      configValue: cfgVal,
      dbTableValue: tableVal,
      dbSettingsValue: settingsVal,
      matches,
    };
  });

  const rows = [slotRow, ...tierRows];
  return {
    ok: rows.every((r) => r.matches),
    rows,
  };
}

export function formatPriceComparisonReport(result: PriceComparisonResult): string {
  const lines: string[] = [
    "Item                   | config.json | DB stored  | DB settings | Status",
    "-----------------------+-------------+------------+-------------+---------",
  ];
  for (const row of result.rows) {
    const cfg = row.configValue === null ? "MISSING" : `${row.configValue} HP`;
    const db = row.dbTableValue === null ? "MISSING" : `${row.dbTableValue} HP`;
    const st =
      row.dbSettingsValue === undefined
        ? "(same)"
        : row.dbSettingsValue === null
          ? "MISSING"
          : `${row.dbSettingsValue} HP`;
    const status = row.matches ? "MATCH" : "MISMATCH";
    lines.push(
      `${row.label.padEnd(22)} | ${cfg.padEnd(11)} | ${db.padEnd(10)} | ${st.padEnd(11)} | ${status}`,
    );
  }
  lines.push("");
  lines.push(
    result.ok
      ? "OK: config.json and database offer prices match."
      : "ERROR: Offer price mismatch detected. Run `npm run import:config`, re-check with `npm run check:prices`, and restart the server.",
  );
  return lines.join("\n");
}

function parseConfigArg(argv: string[]): string {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--config" && argv[i + 1]) {
      return path.resolve(process.cwd(), argv[i + 1]);
    }
  }
  return path.resolve(process.cwd(), "config.json");
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is missing in .env.local. Cannot connect to Postgres.",
    );
  }

  const configPath = parseConfigArg(process.argv.slice(2));
  const config = loadConfigFromFile(configPath);

  const client = new Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    const [settingsRes, tiersRes] = await Promise.all([
      client.query<{ value: unknown }>(
        `SELECT value FROM settings WHERE key = 'config:offers' LIMIT 1`,
      ),
      client.query<TierCost>(
        `SELECT added_seconds, total_cost FROM extra_time_tiers ORDER BY added_seconds ASC`,
      ),
    ]);

    const result = compareOfferPrices({
      configSlotPrice: config.offers.presentation_slot.price,
      configTiers: config.offers.extra_time.tiers,
      dbSettingsOffers: settingsRes.rows[0]?.value ?? null,
      dbTiers: tiersRes.rows,
    });

    console.log(formatPriceComparisonReport(result));
    if (!result.ok) {
      process.exit(1);
    }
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
    console.error("CHECK PRICES FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
