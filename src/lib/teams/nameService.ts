import "server-only";
import { getConfig } from "@/lib/config/loader";
import { withPgTransaction } from "@/lib/db/pg";
import { invalidateAllTeamCaches } from "@/lib/cache/serverCache";
import {
  DEFAULT_TEAM_NAME_TEMPLATE,
  formatDefaultTeamName,
  isDefaultTeamName,
} from "@/lib/formatters";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import {
  checkReservedTeamName,
  validateTeamNameFormat,
} from "@/lib/teams/nameValidation";

const TEAM_NAME_ADVISORY_LOCK_KEY = 900_101;
export const TEAM_NAME_RATE_LIMIT_MAX = 10;
export const TEAM_NAME_RATE_LIMIT_WINDOW_MS = 60_000;

export interface TeamNameTxClient {
  query<R = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface TeamNameServiceDeps {
  runTransaction: <T>(
    fn: (client: TeamNameTxClient) => Promise<T>,
  ) => Promise<T>;
  getTeamSettings: () => {
    teamNumbers: number[];
    defaultNameTemplate: string;
    technicalTeamLabel: string;
  };
  invalidateCaches: () => void;
  broadcastUpdate: () => Promise<void>;
  now?: () => number;
}

export type TeamNameMutationOutcome =
  | { ok: true; team: { number: number; name: string } }
  | { ok: false; status: 400 | 404 | 409 | 429; error: string };

const globalForTeamNameRateLimit = globalThis as unknown as {
  __hackpointsTeamNameAttempts?: Map<number, number[]>;
};

function getAttemptsStore(): Map<number, number[]> {
  if (!globalForTeamNameRateLimit.__hackpointsTeamNameAttempts) {
    globalForTeamNameRateLimit.__hackpointsTeamNameAttempts = new Map();
  }
  return globalForTeamNameRateLimit.__hackpointsTeamNameAttempts;
}

export function resetTeamNameRateLimiterForTests(): void {
  getAttemptsStore().clear();
}

export function consumeTeamNameRateLimit(
  teamNumber: number,
  nowMs: number = Date.now(),
): { allowed: true } | { allowed: false } {
  const store = getAttemptsStore();
  const windowStart = nowMs - TEAM_NAME_RATE_LIMIT_WINDOW_MS;
  const recent = (store.get(teamNumber) ?? []).filter((ts) => ts > windowStart);

  if (recent.length >= TEAM_NAME_RATE_LIMIT_MAX) {
    store.set(teamNumber, recent);
    return { allowed: false };
  }

  recent.push(nowMs);
  store.set(teamNumber, recent);
  return { allowed: true };
}

function getDefaultDeps(): TeamNameServiceDeps {
  return {
    runTransaction: (fn) => withPgTransaction(fn),
    getTeamSettings: () => {
      const config = getConfig();
      return {
        teamNumbers: config.teams.map((t) => t.number),
        defaultNameTemplate:
          config.settings.teams?.default_name_template ??
          DEFAULT_TEAM_NAME_TEMPLATE,
        technicalTeamLabel: config.settings.labels.technical_team,
      };
    },
    invalidateCaches: invalidateAllTeamCaches,
    broadcastUpdate: () => broadcastRealtimeEvent("ranking_updated"),
  };
}

function isUniqueViolationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { code?: unknown }).code === "23505";
}

interface LockedTeamRow {
  number: number;
  name: string;
}

async function lockAllTeams(
  client: TeamNameTxClient,
): Promise<LockedTeamRow[]> {
  await client.query(`SELECT pg_advisory_xact_lock($1)`, [
    TEAM_NAME_ADVISORY_LOCK_KEY,
  ]);
  const res = await client.query<LockedTeamRow>(
    `SELECT number, name FROM teams ORDER BY number ASC FOR UPDATE`,
  );
  return res.rows.map((r) => ({
    number: Number(r.number),
    name: String(r.name),
  }));
}

async function applyValidatedTeamNameWithDeps(
  params: {
    teamNumber: number;
    rawName: string;
    requireUnnamed: boolean;
    expectedCurrentName?: string;
  },
  deps: TeamNameServiceDeps,
): Promise<TeamNameMutationOutcome> {
  const formatCheck = validateTeamNameFormat(params.rawName);
  if (!formatCheck.ok) {
    return { ok: false, status: 400, error: formatCheck.error };
  }

  const settings = deps.getTeamSettings();
  const normalizedName = formatCheck.normalizedName;

  const txOutcome = await deps.runTransaction<TeamNameMutationOutcome>(
    async (client) => {
      const lockedTeams = await lockAllTeams(client);
      const current = lockedTeams.find((t) => t.number === params.teamNumber);
      if (!current) {
        return { ok: false, status: 404, error: "Team not found." };
      }

      if (
        params.requireUnnamed &&
        !isDefaultTeamName(current, settings.defaultNameTemplate)
      ) {
        return {
          ok: false,
          status: 409,
          error: "Your team name is already set",
        };
      }

      if (
        params.expectedCurrentName !== undefined &&
        current.name !== params.expectedCurrentName
      ) {
        return {
          ok: false,
          status: 409,
          error: `Your team name was just updated to "${current.name}". Review the updated name before saving again.`,
        };
      }

      const allTeamNumbers = Array.from(
        new Set([
          ...settings.teamNumbers,
          ...lockedTeams.map((t) => t.number),
        ]),
      );

      const availability = checkReservedTeamName(normalizedName, {
        teamNumbers: allTeamNumbers,
        defaultNameTemplate: settings.defaultNameTemplate,
        technicalTeamLabel: settings.technicalTeamLabel,
        existingTeams: lockedTeams,
        excludeTeamNumber: params.teamNumber,
      });

      if (!availability.ok) {
        return {
          ok: false,
          status: availability.reason === "taken" ? 409 : 400,
          error: availability.error,
        };
      }

      try {
        await client.query(`UPDATE teams SET name = $1 WHERE number = $2`, [
          normalizedName,
          params.teamNumber,
        ]);
      } catch (err) {
        if (isUniqueViolationError(err)) {
          return {
            ok: false,
            status: 409,
            error: "This name is already taken.",
          };
        }
        throw err;
      }

      return {
        ok: true,
        team: { number: params.teamNumber, name: normalizedName },
      };
    },
  );

  if (txOutcome.ok) {
    deps.invalidateCaches();
    await deps.broadcastUpdate();
  }

  return txOutcome;
}

/**
 * Sets a team's self-chosen name once inside a serialized DB transaction.
 * Rejects already-named teams with 409, collisions with 409, invalid/reserved names with 400,
 * and excessive attempts with 429.
 */
export async function claimTeamNameWithDeps(
  params: { teamNumber: number; rawName: string },
  deps: TeamNameServiceDeps,
): Promise<TeamNameMutationOutcome> {
  const rateCheck = consumeTeamNameRateLimit(
    params.teamNumber,
    deps.now ? deps.now() : Date.now(),
  );
  if (!rateCheck.allowed) {
    return {
      ok: false,
      status: 429,
      error: "Too many attempts. Please wait a minute before trying again.",
    };
  }

  return applyValidatedTeamNameWithDeps(
    { ...params, requireUnnamed: true },
    deps,
  );
}

/**
 * Allows an authenticated team to change its own name after initial setup
 * inside the serialized team transaction, guarding against stale concurrent writes
 * via optional `expectedCurrentName`, duplicate names, reserved names, and rate limits.
 */
export async function updateOwnTeamNameWithDeps(
  params: {
    teamNumber: number;
    rawName: string;
    expectedCurrentName?: string;
  },
  deps: TeamNameServiceDeps,
): Promise<TeamNameMutationOutcome> {
  const rateCheck = consumeTeamNameRateLimit(
    params.teamNumber,
    deps.now ? deps.now() : Date.now(),
  );
  if (!rateCheck.allowed) {
    return {
      ok: false,
      status: 429,
      error: "Too many attempts. Please wait a minute before trying again.",
    };
  }

  return applyValidatedTeamNameWithDeps(
    { ...params, requireUnnamed: false },
    deps,
  );
}

/**
 * Allows the technical team to rename any team inside a serialized transaction,
 * enforcing identical format, reserved-name, and case/accent-insensitive uniqueness rules.
 */
export async function techRenameTeamWithDeps(
  params: { teamNumber: number; rawName: string },
  deps: TeamNameServiceDeps,
): Promise<TeamNameMutationOutcome> {
  return applyValidatedTeamNameWithDeps(
    { ...params, requireUnnamed: false },
    deps,
  );
}

/**
 * Resets a team's stored name back to its configured placeholder (e.g. `"Team 1"`).
 * Keeps the team's session intact so their next visit redirects to `/team/setup`.
 */
export async function techResetTeamNameWithDeps(
  params: { teamNumber: number },
  deps: TeamNameServiceDeps,
): Promise<TeamNameMutationOutcome> {
  const settings = deps.getTeamSettings();
  const placeholderName = formatDefaultTeamName(
    params.teamNumber,
    settings.defaultNameTemplate,
  );

  const txOutcome = await deps.runTransaction<TeamNameMutationOutcome>(
    async (client) => {
      const lockedTeams = await lockAllTeams(client);
      const current = lockedTeams.find((t) => t.number === params.teamNumber);
      if (!current) {
        return { ok: false, status: 404, error: "Team not found." };
      }

      await client.query(
        `UPDATE teams SET name = $1 WHERE number = $2`,
        [placeholderName, params.teamNumber],
      );

      return {
        ok: true,
        team: { number: params.teamNumber, name: placeholderName },
      };
    },
  );

  if (txOutcome.ok) {
    deps.invalidateCaches();
    await deps.broadcastUpdate();
  }

  return txOutcome;
}

export async function claimTeamName(
  teamNumber: number,
  rawName: string,
): Promise<TeamNameMutationOutcome> {
  return claimTeamNameWithDeps({ teamNumber, rawName }, getDefaultDeps());
}

export async function updateOwnTeamName(
  teamNumber: number,
  rawName: string,
  expectedCurrentName?: string,
): Promise<TeamNameMutationOutcome> {
  return updateOwnTeamNameWithDeps(
    { teamNumber, rawName, expectedCurrentName },
    getDefaultDeps(),
  );
}

export async function techRenameTeam(
  teamNumber: number,
  rawName: string,
): Promise<TeamNameMutationOutcome> {
  return techRenameTeamWithDeps({ teamNumber, rawName }, getDefaultDeps());
}

export async function techResetTeamName(
  teamNumber: number,
): Promise<TeamNameMutationOutcome> {
  return techResetTeamNameWithDeps({ teamNumber }, getDefaultDeps());
}
