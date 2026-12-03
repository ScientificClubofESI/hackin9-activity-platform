/**
 * Next.js server startup hook.
 * Validates environment variables eagerly on server boot (skipping production build phase
 * so CI/local builds succeed before runtime secrets are mounted).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return;
  }

  const { getServerEnv } = await import("@/lib/env");
  getServerEnv();
}
