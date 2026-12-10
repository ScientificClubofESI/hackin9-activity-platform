import "server-only";
import { loadConfigFromFile } from "./parse";
import type { HackinConfig } from "./schema";

let cachedConfig: HackinConfig | null = null;

/**
 * Returns the validated HackPoints configuration from /config.json.
 * Caches in memory during server execution unless `fresh: true` is passed.
 */
export function getConfig(options?: { fresh?: boolean }): HackinConfig {
  if (cachedConfig && !options?.fresh) {
    return cachedConfig;
  }
  cachedConfig = loadConfigFromFile();
  return cachedConfig;
}

export { loadConfigFromFile, parseAndValidateConfig } from "./parse";
export { getConfiguredTeamCount } from "./schema";
