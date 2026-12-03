import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getServerEnv } from "@/lib/env";

let cachedAdminClient: SupabaseClient | null = null;

/**
 * Returns a server-only Supabase admin client authenticated with SUPABASE_SECRET_KEY.
 * Bypasses RLS; must ONLY be used inside trusted server route handlers and server modules
 * after explicit session/authorization checks.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (cachedAdminClient) {
    return cachedAdminClient;
  }

  const env = getServerEnv();
  cachedAdminClient = createClient(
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

  return cachedAdminClient;
}
