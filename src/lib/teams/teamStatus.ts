import "server-only";
import { getConfig } from "@/lib/config/loader";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  isDefaultTeamName,
} from "@/lib/formatters";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export interface TeamNamingStatus {
  number: number;
  name: string;
  defaultNameTemplate: string;
  needsSetup: boolean;
}

/**
 * Loads the team's current database name and resolves whether it still
 * equals the configured unnamed placeholder (`"Team {number}"`).
 * Returns `null` if the team row does not exist.
 */
export async function getTeamNamingStatus(
  teamNumber: number,
): Promise<TeamNamingStatus | null> {
  const config = getConfig();
  const defaultNameTemplate =
    config.settings.teams?.default_name_template ?? DEFAULT_TEAM_NAME_TEMPLATE;

  const admin = getSupabaseAdminClient();
  const { data: team, error } = await admin
    .from("teams")
    .select("number, name")
    .eq("number", teamNumber)
    .maybeSingle();

  if (error || !team) {
    return null;
  }

  const number = Number(team.number);
  const name = String(team.name);
  return {
    number,
    name,
    defaultNameTemplate,
    needsSetup: isDefaultTeamName({ number, name }, defaultNameTemplate),
  };
}
