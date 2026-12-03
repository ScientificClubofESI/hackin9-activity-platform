import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { getServerEnv } from "@/lib/env";
import { isPerfLoggingEnabled, recordDbTiming } from "@/lib/perf";

const globalForPg = globalThis as unknown as {
  __hackpointsPgPool?: Pool;
};

/**
 * Shared server-only Postgres connection pool cached on globalThis so
 * TCP/TLS connections are reused across hot reloads and Next.js server chunks.
 */
export function getPgPool(): Pool {
  if (globalForPg.__hackpointsPgPool) {
    return globalForPg.__hackpointsPgPool;
  }
  const { DATABASE_URL } = getServerEnv();
  const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
  });
  globalForPg.__hackpointsPgPool = pool;
  return pool;
}

export interface InstrumentedQueryClient {
  query<R = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

function wrapQueryClient(client: PoolClient): PoolClient {
  if (!isPerfLoggingEnabled()) {
    return client;
  }
  const originalQuery = client.query.bind(client) as (
    ...args: unknown[]
  ) => Promise<unknown>;
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "query") {
        return async (...args: unknown[]) => {
          const t0 = performance.now();
          try {
            return await originalQuery(...args);
          } finally {
            recordDbTiming(performance.now() - t0, 1);
          }
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export async function withPgQuery<T>(
  fn: (client: InstrumentedQueryClient) => Promise<T>,
): Promise<T> {
  const pool = getPgPool();
  const wrapped: InstrumentedQueryClient = {
    async query<R = Record<string, unknown>>(
      text: string,
      values?: unknown[],
    ): Promise<{ rows: R[]; rowCount: number | null }> {
      const t0 = performance.now();
      try {
        const res = await pool.query<QueryResultRow>(text, values);
        return {
          rows: res.rows as unknown as R[],
          rowCount: res.rowCount,
        };
      } finally {
        if (isPerfLoggingEnabled()) {
          recordDbTiming(performance.now() - t0, 1);
        }
      }
    },
  };
  return fn(wrapped);
}

export async function withPgTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const rawClient = await getPgPool().connect();
  const client = wrapQueryClient(rawClient);
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    rawClient.release();
  }
}
