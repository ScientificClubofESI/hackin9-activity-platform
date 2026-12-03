import { AsyncLocalStorage } from "node:async_hooks";

interface PerfContext {
  route: string;
  queries: number;
  dbMs: number;
  broadcastMs: number;
  startMs: number;
}

const perfStorage = new AsyncLocalStorage<PerfContext>();

export function isPerfLoggingEnabled(): boolean {
  return (
    process.env.NODE_ENV === "development" || process.env.PERF_LOG === "1"
  );
}

export function recordDbTiming(ms: number, queryCount = 1): void {
  const ctx = perfStorage.getStore();
  if (!ctx) return;
  ctx.queries += queryCount;
  ctx.dbMs += ms;
}

export function recordBroadcastTiming(ms: number): void {
  const ctx = perfStorage.getStore();
  if (!ctx) return;
  ctx.broadcastMs += ms;
}

export async function measureDbCall<T>(
  queryCount: number,
  fn: () => Promise<T>,
): Promise<T> {
  if (!perfStorage.getStore()) {
    return fn();
  }
  const t0 = performance.now();
  try {
    return await fn();
  } finally {
    recordDbTiming(performance.now() - t0, queryCount);
  }
}

export async function runWithPerf<T>(
  route: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!isPerfLoggingEnabled()) {
    return fn();
  }
  const ctx: PerfContext = {
    route,
    queries: 0,
    dbMs: 0,
    broadcastMs: 0,
    startMs: performance.now(),
  };
  return perfStorage.run(ctx, async () => {
    try {
      return await fn();
    } finally {
      const totalMs = performance.now() - ctx.startMs;
      console.info(
        `[perf] route="${ctx.route}" queries=${ctx.queries} dbMs=${ctx.dbMs.toFixed(1)} broadcastMs=${ctx.broadcastMs.toFixed(1)} totalMs=${totalMs.toFixed(1)}`,
      );
    }
  });
}

