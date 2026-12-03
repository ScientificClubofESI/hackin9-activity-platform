import "server-only";
import { Pool, type PoolClient } from "pg";
import { getServerEnv } from "@/lib/env";

let cachedPool: Pool | null = null;

/**
 * Server-only Postgres connection pool using DATABASE_URL.
 * Used for multi-statement transactions (such as cancellations/replacements)
 * where deferred triggers like `trg_pm_non_negative` must run atomically at COMMIT.
 */
export function getPgPool(): Pool {
  if (cachedPool) {
    return cachedPool;
  }
  const { DATABASE_URL } = getServerEnv();
  cachedPool = new Pool({
    connectionString: DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: 5,
  });
  return cachedPool;
}

export async function withPgTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPgPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
