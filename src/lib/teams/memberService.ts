import "server-only";
import { invalidateScoreCaches } from "@/lib/cache/serverCache";
import { getConfig } from "@/lib/config/loader";
import { withPgQuery, withPgTransaction } from "@/lib/db/pg";
import { DEFAULT_TEAM_NAME_TEMPLATE } from "@/lib/formatters";
import { broadcastRealtimeEvent } from "@/lib/supabase/realtime";
import { toSafeInt } from "@/lib/validation/ids";
import {
  canonicalMemberNameKey,
  validateMemberNameFormat,
} from "./memberValidation";

const MEMBER_LOCK_BASE_KEY = 910_000;

export interface ManagedTeamMember {
  id: number;
  teamNumber: number;
  name: string;
}

export interface ManagedTeamRecord {
  number: number;
  name: string;
  members: ManagedTeamMember[];
}

export interface TeamsDirectorySnapshot {
  defaultNameTemplate: string;
  teams: ManagedTeamRecord[];
}

export interface MemberTxClient {
  query<R = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface MemberServiceDeps {
  runQuery: <T>(fn: (client: MemberTxClient) => Promise<T>) => Promise<T>;
  runTransaction: <T>(fn: (client: MemberTxClient) => Promise<T>) => Promise<T>;
  getDefaultNameTemplate: () => string;
  invalidateCaches: (teamNumbers?: number[]) => void;
  broadcastUpdates: (teamNumber: number) => Promise<void>;
}

export type AddMemberOutcome =
  | { ok: true; member: ManagedTeamMember; members: ManagedTeamMember[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

export type UpdateMemberOutcome =
  | { ok: true; member: ManagedTeamMember; members: ManagedTeamMember[] }
  | { ok: false; status: 400 | 404 | 409; error: string };

export type RemoveMemberOutcome =
  | { ok: true; removedMemberId: number; members: ManagedTeamMember[] }
  | { ok: false; status: 404; error: string };

function getDefaultDeps(): MemberServiceDeps {
  return {
    runQuery: (fn) => withPgQuery(fn),
    runTransaction: (fn) => withPgTransaction(fn),
    getDefaultNameTemplate: () =>
      getConfig().settings.teams?.default_name_template ??
      DEFAULT_TEAM_NAME_TEMPLATE,
    invalidateCaches: invalidateScoreCaches,
    broadcastUpdates: async (teamNumber: number) => {
      await Promise.allSettled([
        broadcastRealtimeEvent("ranking_updated", {
          kind: "team_members_updated",
          teamNumber,
        }),
        broadcastRealtimeEvent("activity_state_updated", {
          kind: "team_members_updated",
          teamNumber,
        }),
      ]);
    },
  };
}

function isUniqueViolationError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return (err as { code?: unknown }).code === "23505";
}

function mapMemberRows(
  rows: Array<{
    id: number | string;
    team_number: number | string;
    name: string;
  }>,
): ManagedTeamMember[] {
  return rows.map((r) => ({
    id: toSafeInt(r.id),
    teamNumber: toSafeInt(r.team_number),
    name: String(r.name),
  }));
}

export async function listTeamsWithMembersWithDeps(
  deps: Pick<MemberServiceDeps, "runQuery" | "getDefaultNameTemplate">,
): Promise<TeamsDirectorySnapshot> {
  const { teamsRows, membersRows } = await deps.runQuery(async (client) => {
    const [teamsRes, membersRes] = await Promise.all([
      client.query<{ number: number | string; name: string }>(
        `SELECT number, name FROM teams ORDER BY number ASC`,
      ),
      client.query<{
        id: number | string;
        team_number: number | string;
        name: string;
      }>(`SELECT id, team_number, name FROM members ORDER BY team_number ASC, id ASC`),
    ]);
    return {
      teamsRows: teamsRes.rows,
      membersRows: membersRes.rows,
    };
  });

  const membersByTeam = new Map<number, ManagedTeamMember[]>();
  for (const m of mapMemberRows(membersRows)) {
    const bucket = membersByTeam.get(m.teamNumber) ?? [];
    bucket.push(m);
    membersByTeam.set(m.teamNumber, bucket);
  }

  return {
    defaultNameTemplate: deps.getDefaultNameTemplate(),
    teams: teamsRows.map((t) => {
      const teamNum = toSafeInt(t.number);
      return {
        number: teamNum,
        name: String(t.name),
        members: membersByTeam.get(teamNum) ?? [],
      };
    }),
  };
}

export async function addTeamMemberWithDeps(
  params: { teamNumber: number; rawName: string },
  deps: MemberServiceDeps,
): Promise<AddMemberOutcome> {
  const check = validateMemberNameFormat(params.rawName);
  if (!check.ok) {
    return { ok: false, status: 400, error: check.error };
  }

  const normalizedName = check.normalizedName;
  const canonicalTarget = canonicalMemberNameKey(normalizedName);

  const outcome = await deps.runTransaction<AddMemberOutcome>(
    async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [
        MEMBER_LOCK_BASE_KEY + params.teamNumber,
      ]);

      const teamRes = await client.query<{ number: number | string }>(
        `SELECT number FROM teams WHERE number = $1 FOR UPDATE`,
        [params.teamNumber],
      );
      if (!teamRes.rows[0]) {
        return { ok: false, status: 404, error: "Team not found." };
      }

      const existingRes = await client.query<{
        id: number | string;
        team_number: number | string;
        name: string;
      }>(
        `SELECT id, team_number, name
         FROM members
         WHERE team_number = $1
         ORDER BY id ASC
         FOR UPDATE`,
        [params.teamNumber],
      );
      const currentMembers = mapMemberRows(existingRes.rows);

      if (
        currentMembers.some(
          (m) => canonicalMemberNameKey(m.name) === canonicalTarget,
        )
      ) {
        return {
          ok: false,
          status: 409,
          error: "This member is already in the team.",
        };
      }

      try {
        const insertedRes = await client.query<{
          id: number | string;
          team_number: number | string;
          name: string;
        }>(
          `INSERT INTO members (team_number, name)
           VALUES ($1, $2)
           RETURNING id, team_number, name`,
          [params.teamNumber, normalizedName],
        );
        const inserted = mapMemberRows(insertedRes.rows)[0];
        return {
          ok: true,
          member: inserted,
          members: [...currentMembers, inserted],
        };
      } catch (err) {
        if (isUniqueViolationError(err)) {
          return {
            ok: false,
            status: 409,
            error: "This member is already in the team.",
          };
        }
        throw err;
      }
    },
  );

  if (outcome.ok) {
    deps.invalidateCaches([params.teamNumber]);
    await deps.broadcastUpdates(params.teamNumber);
  }

  return outcome;
}

export async function updateTeamMemberWithDeps(
  params: { teamNumber: number; memberId: number; rawName: string },
  deps: MemberServiceDeps,
): Promise<UpdateMemberOutcome> {
  const check = validateMemberNameFormat(params.rawName);
  if (!check.ok) {
    return { ok: false, status: 400, error: check.error };
  }

  const normalizedName = check.normalizedName;
  const canonicalTarget = canonicalMemberNameKey(normalizedName);

  const outcome = await deps.runTransaction<UpdateMemberOutcome>(
    async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [
        MEMBER_LOCK_BASE_KEY + params.teamNumber,
      ]);

      const teamRes = await client.query<{ number: number | string }>(
        `SELECT number FROM teams WHERE number = $1 FOR UPDATE`,
        [params.teamNumber],
      );
      if (!teamRes.rows[0]) {
        return { ok: false, status: 404, error: "Team not found." };
      }

      const existingRes = await client.query<{
        id: number | string;
        team_number: number | string;
        name: string;
      }>(
        `SELECT id, team_number, name
         FROM members
         WHERE team_number = $1
         ORDER BY id ASC
         FOR UPDATE`,
        [params.teamNumber],
      );
      const currentMembers = mapMemberRows(existingRes.rows);
      const target = currentMembers.find((m) => m.id === params.memberId);

      if (!target) {
        return {
          ok: false,
          status: 404,
          error: "Member not found in this team.",
        };
      }

      if (
        currentMembers.some(
          (m) =>
            m.id !== params.memberId &&
            canonicalMemberNameKey(m.name) === canonicalTarget,
        )
      ) {
        return {
          ok: false,
          status: 409,
          error: "A member with this name already exists in the team.",
        };
      }

      try {
        const updatedRes = await client.query<{
          id: number | string;
          team_number: number | string;
          name: string;
        }>(
          `UPDATE members
           SET name = $1
           WHERE id = $2 AND team_number = $3
           RETURNING id, team_number, name`,
          [normalizedName, params.memberId, params.teamNumber],
        );
        const updated = mapMemberRows(updatedRes.rows)[0];
        if (!updated) {
          return {
            ok: false,
            status: 404,
            error: "Member not found in this team.",
          };
        }

        return {
          ok: true,
          member: updated,
          members: currentMembers.map((m) =>
            m.id === params.memberId ? updated : m,
          ),
        };
      } catch (err) {
        if (isUniqueViolationError(err)) {
          return {
            ok: false,
            status: 409,
            error: "A member with this name already exists in the team.",
          };
        }
        throw err;
      }
    },
  );

  if (outcome.ok) {
    deps.invalidateCaches([params.teamNumber]);
    await deps.broadcastUpdates(params.teamNumber);
  }

  return outcome;
}

export async function removeTeamMemberWithDeps(
  params: { teamNumber: number; memberId: number },
  deps: MemberServiceDeps,
): Promise<RemoveMemberOutcome> {
  const outcome = await deps.runTransaction<RemoveMemberOutcome>(
    async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [
        MEMBER_LOCK_BASE_KEY + params.teamNumber,
      ]);

      const deletedRes = await client.query<{ id: number | string }>(
        `DELETE FROM members
         WHERE id = $1 AND team_number = $2
         RETURNING id`,
        [params.memberId, params.teamNumber],
      );

      if (!deletedRes.rows[0]) {
        return {
          ok: false,
          status: 404,
          error: "Member not found in this team.",
        };
      }

      const remainingRes = await client.query<{
        id: number | string;
        team_number: number | string;
        name: string;
      }>(
        `SELECT id, team_number, name
         FROM members
         WHERE team_number = $1
         ORDER BY id ASC`,
        [params.teamNumber],
      );

      return {
        ok: true,
        removedMemberId: toSafeInt(deletedRes.rows[0].id),
        members: mapMemberRows(remainingRes.rows),
      };
    },
  );

  if (outcome.ok) {
    deps.invalidateCaches([params.teamNumber]);
    await deps.broadcastUpdates(params.teamNumber);
  }

  return outcome;
}

export async function listTeamsWithMembers(): Promise<TeamsDirectorySnapshot> {
  return listTeamsWithMembersWithDeps(getDefaultDeps());
}

export async function addTeamMember(
  teamNumber: number,
  rawName: string,
): Promise<AddMemberOutcome> {
  return addTeamMemberWithDeps({ teamNumber, rawName }, getDefaultDeps());
}

export async function updateTeamMember(
  teamNumber: number,
  memberId: number,
  rawName: string,
): Promise<UpdateMemberOutcome> {
  return updateTeamMemberWithDeps(
    { teamNumber, memberId, rawName },
    getDefaultDeps(),
  );
}

export async function removeTeamMember(
  teamNumber: number,
  memberId: number,
): Promise<RemoveMemberOutcome> {
  return removeTeamMemberWithDeps({ teamNumber, memberId }, getDefaultDeps());
}
