import "server-only";
import { getConfig } from "@/lib/config/loader";

/**
 * Reads the configured per-team activity earned-points ceiling (`null` disables it).
 */
export function getConfiguredEarnedCeiling(): number | null {
  try {
    return getConfig().scoring.team_earned_ceiling ?? null;
  } catch {
    return null;
  }
}
