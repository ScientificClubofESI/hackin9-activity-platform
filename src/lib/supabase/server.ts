import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";

const globalForSupabase = globalThis as unknown as {
  __hackpointsSupabaseAdmin?: SupabaseClient;
};

/**
 * Returns a server-only Supabase admin client authenticated with SUPABASE_SECRET_KEY.
 * Cached on globalThis so connections and configuration persist across hot reloads.
 * Bypasses RLS; must ONLY be used inside trusted server route handlers and server modules
 * after explicit session/authorization checks.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (globalForSupabase.__hackpointsSupabaseAdmin) {
    return globalForSupabase.__hackpointsSupabaseAdmin;
  }

  const env = getServerEnv();
  const client = createClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SECRET_KEY,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );

  globalForSupabase.__hackpointsSupabaseAdmin = client;
  return client;
}
