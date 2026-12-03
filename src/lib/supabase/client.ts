"use client";

import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPublicEnv } from "@/lib/env.public";

let cachedBrowserClient: SupabaseClient | null = null;

/**
 * Browser Supabase client authenticated with NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.
 * Restricted to subscribing to Supabase Realtime Broadcast events and calling the
 * anonymous evaluation RPC (`submit_anonymous_evaluation`).
 */
export function getSupabaseBrowserClient(): SupabaseClient {
  if (cachedBrowserClient) {
    return cachedBrowserClient;
  }

  const env = getPublicEnv();
  cachedBrowserClient = createBrowserClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );

  return cachedBrowserClient;
}
