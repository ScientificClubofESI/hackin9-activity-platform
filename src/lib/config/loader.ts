import "server-only";
import fs from "node:fs";
import path from "node:path";
import { loadConfigFromFile } from "./parse";
import type { HackinConfig } from "./schema";

export const CONFIG_CACHE_TTL_MS = 2_000;

interface CachedConfigEntry {
  config: HackinConfig;
  configPath: string;
  mtimeMs: number;
  expiresAt: number;
}

const DEFAULT_CONFIG_PATH = path.resolve(process.cwd(), "config.json");

let cachedEntry: CachedConfigEntry | null = null;

function readFileMtimeMs(configPath: string): number {
  try {
    return fs.statSync(/*turbopackIgnore: true*/ configPath).mtimeMs;
  } catch {
    return -1;
  }
}

/**
 * Clears the in-memory config.json cache so the next `getConfig()` call reads from disk.
 */
export function invalidateConfigCache(): void {
  cachedEntry = null;
}

/**
 * Returns the validated HackPoints configuration from /config.json.
 * Uses a short TTL + file mtime check so edits to config.json take effect promptly,
 * and supports `fresh: true` to force an immediate reload.
 */
export function getConfig(options?: {
  fresh?: boolean;
  nowMs?: number;
  configPath?: string;
}): HackinConfig {
  const configPath = options?.configPath ?? DEFAULT_CONFIG_PATH;
  const nowMs = options?.nowMs ?? Date.now();
  const mtimeMs = readFileMtimeMs(configPath);

  if (
    !options?.fresh &&
    cachedEntry &&
    cachedEntry.configPath === configPath &&
    cachedEntry.mtimeMs === mtimeMs &&
    nowMs < cachedEntry.expiresAt
  ) {
    return cachedEntry.config;
  }

  const config = loadConfigFromFile(configPath);
  cachedEntry = {
    config,
    configPath,
    mtimeMs,
    expiresAt: nowMs + CONFIG_CACHE_TTL_MS,
  };
  return config;
}

export { loadConfigFromFile, parseAndValidateConfig } from "./parse";
export { getConfiguredTeamCount } from "./schema";
