import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "pg";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  if (
    str.includes('"') ||
    str.includes(",") ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toUtf8BomCsv(
  columns: string[],
  rows: Array<Record<string, unknown>>,
): string {
  const lines = [columns.join(",")];
  for (const row of rows) {
    lines.push(columns.map((col) => csvEscape(row[col])).join(","));
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

function formatBackupFolderName(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("DATABASE_URL is missing in .env.local.");
    process.exit(1);
  }

  const client = new Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });

  await client.connect();

  try {
    const [
      teamTotalsRes,
      movementsRes,
      checkinsRes,
      statesRes,
      slotsRes,
      presentationsRes,
      evaluationsRes,
    ] = await Promise.all([
      client.query(
        `SELECT team_number, name, total, rank
         FROM team_totals
         ORDER BY rank ASC, team_number ASC`,
      ),
      client.query(
        `SELECT id, team_number, kind, points, activity_id, label, result,
                rule_snapshot, entered_by, transfer_id, related_team,
                digit_position, status, replaces_id, cancelled_by,
                cancelled_at, created_at, updated_at
         FROM point_movements
         ORDER BY id ASC`,
      ),
      client.query(
        `SELECT id, activity_id, team_number, member_id, validated_at,
                validated_by, cancelled
         FROM checkin_validations
         ORDER BY id ASC`,
      ),
      client.query(
        `SELECT activity_id, team_number, status, place, data, updated_at
         FROM activity_team_state
         ORDER BY activity_id ASC, team_number ASC`,
      ),
      client.query(
        `SELECT number, start_time, team_number, origin, assigned_at
         FROM slots
         ORDER BY number ASC`,
      ),
      client.query(
        `SELECT team_number, status, window_open, extra_seconds,
                extra_time_paid, opened_at, closed_at, updated_at
         FROM presentations
         ORDER BY team_number ASC`,
      ),
      // Anonymity preserved: NO id and NO created_at timestamps are exported.
      client.query(
        `SELECT team_number, score, justification, hidden
         FROM evaluations
         ORDER BY team_number ASC, score DESC`,
      ),
    ]);

    const now = new Date();
    const stamp = formatBackupFolderName(now);
    const outDir = path.resolve(process.cwd(), "backups", stamp);
    mkdirSync(outDir, { recursive: true });

    const payload = {
      exportedAt: now.toISOString(),
      counts: {
        team_totals: teamTotalsRes.rows.length,
        point_movements: movementsRes.rows.length,
        checkin_validations: checkinsRes.rows.length,
        activity_team_state: statesRes.rows.length,
        slots: slotsRes.rows.length,
        presentations: presentationsRes.rows.length,
        evaluations: evaluationsRes.rows.length,
      },
      team_totals: teamTotalsRes.rows,
      point_movements: movementsRes.rows,
      checkin_validations: checkinsRes.rows,
      activity_team_state: statesRes.rows,
      slots: slotsRes.rows,
      presentations: presentationsRes.rows,
      evaluations: evaluationsRes.rows,
    };

    writeFileSync(
      path.join(outDir, `backup-${stamp}.json`),
      JSON.stringify(payload, null, 2),
      "utf8",
    );

    const tables: Array<{
      filename: string;
      columns: string[];
      rows: Array<Record<string, unknown>>;
    }> = [
      {
        filename: "team_totals.csv",
        columns: ["team_number", "name", "total", "rank"],
        rows: teamTotalsRes.rows,
      },
      {
        filename: "point_movements.csv",
        columns: [
          "id",
          "team_number",
          "kind",
          "points",
          "activity_id",
          "label",
          "result",
          "rule_snapshot",
          "entered_by",
          "transfer_id",
          "related_team",
          "digit_position",
          "status",
          "replaces_id",
          "cancelled_by",
          "cancelled_at",
          "created_at",
          "updated_at",
        ],
        rows: movementsRes.rows,
      },
      {
        filename: "checkin_validations.csv",
        columns: [
          "id",
          "activity_id",
          "team_number",
          "member_id",
          "validated_at",
          "validated_by",
          "cancelled",
        ],
        rows: checkinsRes.rows,
      },
      {
        filename: "activity_team_state.csv",
        columns: [
          "activity_id",
          "team_number",
          "status",
          "place",
          "data",
          "updated_at",
        ],
        rows: statesRes.rows,
      },
      {
        filename: "slots.csv",
        columns: ["number", "start_time", "team_number", "origin", "assigned_at"],
        rows: slotsRes.rows,
      },
      {
        filename: "presentations.csv",
        columns: [
          "team_number",
          "status",
          "window_open",
          "extra_seconds",
          "extra_time_paid",
          "opened_at",
          "closed_at",
          "updated_at",
        ],
        rows: presentationsRes.rows,
      },
      {
        filename: "evaluations.csv",
        columns: ["team_number", "score", "justification", "hidden"],
        rows: evaluationsRes.rows,
      },
    ];

    for (const table of tables) {
      writeFileSync(
        path.join(outDir, table.filename),
        toUtf8BomCsv(table.columns, table.rows),
        "utf8",
      );
    }

    console.log(`Backup exported cleanly to: ${path.relative(process.cwd(), outDir)}`);
    console.log(JSON.stringify(payload.counts, null, 2));
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(
    "Backup export failed:",
    err instanceof Error ? err.message : "Unknown error",
  );
  process.exit(1);
});
