import path from "node:path";
import dotenv from "dotenv";
import { Client } from "pg";

dotenv.config({ path: path.resolve(process.cwd(), ".env.local"), quiet: true });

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
    const res = await client.query(
      `DELETE FROM evaluations WHERE justification LIKE '[LOADTEST]%'`,
    );
    console.log(
      `Cleanup complete: removed ${res.rowCount ?? 0} [LOADTEST] evaluation row(s).`,
    );
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(
    "Load test cleanup failed:",
    err instanceof Error ? err.message : "Unknown error",
  );
  process.exit(1);
});
