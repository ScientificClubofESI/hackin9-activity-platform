import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addTeamMemberWithDeps,
  listTeamsWithMembersWithDeps,
  removeTeamMemberWithDeps,
  updateTeamMemberWithDeps,
  type MemberServiceDeps,
  type MemberTxClient,
} from "@/lib/teams/memberService";
import {
  canonicalMemberNameKey,
  validateMemberNameFormat,
} from "@/lib/teams/memberValidation";

vi.mock("server-only", () => ({}));

function createFakeMemberDb(initial?: {
  teams?: Array<{ number: number; name: string }>;
  members?: Array<{ id: number; team_number: number; name: string }>;
}) {
  const teams = (
    initial?.teams ?? [
      { number: 1, name: "Pioneers" },
      { number: 2, name: "Titans" },
    ]
  ).map((t) => ({ ...t }));
  const members = (
    initial?.members ?? [
      { id: 10, team_number: 1, name: "Alice" },
      { id: 11, team_number: 1, name: "Bob" },
      { id: 20, team_number: 2, name: "Carol" },
    ]
  ).map((m) => ({ ...m }));

  let nextId = Math.max(0, ...members.map((m) => m.id)) + 1;
  let lockChain: Promise<void> = Promise.resolve();
  const invalidateCaches = vi.fn();
  const broadcastUpdates = vi.fn(async () => undefined);

  const client: MemberTxClient = {
    async query<R = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      const clean = sql.replace(/\s+/g, " ").trim();

      if (clean.includes("pg_advisory_xact_lock")) {
        return { rows: [] as R[], rowCount: 0 };
      }

      if (clean.startsWith("SELECT number, name FROM teams ORDER BY number ASC")) {
        const sorted = [...teams].sort((a, b) => a.number - b.number);
        return { rows: sorted as unknown as R[], rowCount: sorted.length };
      }

      if (clean.startsWith("SELECT number FROM teams WHERE number = $1")) {
        const teamNum = Number(params[0]);
        const hit = teams.filter((t) => t.number === teamNum);
        return { rows: hit as unknown as R[], rowCount: hit.length };
      }

      if (
        clean.startsWith(
          "SELECT id, team_number, name FROM members ORDER BY team_number ASC",
        )
      ) {
        const sorted = [...members].sort(
          (a, b) => a.team_number - b.team_number || a.id - b.id,
        );
        return { rows: sorted as unknown as R[], rowCount: sorted.length };
      }

      if (
        clean.startsWith(
          "SELECT id, team_number, name FROM members WHERE team_number = $1",
        )
      ) {
        const teamNum = Number(params[0]);
        const rows = members
          .filter((m) => m.team_number === teamNum)
          .sort((a, b) => a.id - b.id);
        return { rows: rows as unknown as R[], rowCount: rows.length };
      }

      if (clean.startsWith("INSERT INTO members (team_number, name)")) {
        const teamNum = Number(params[0]);
        const name = String(params[1]);
        if (
          members.some(
            (m) => m.team_number === teamNum && m.name === name,
          )
        ) {
          const dupErr = Object.assign(new Error("duplicate"), { code: "23505" });
          throw dupErr;
        }
        const created = { id: nextId++, team_number: teamNum, name };
        members.push(created);
        return { rows: [created] as unknown as R[], rowCount: 1 };
      }

      if (clean.startsWith("UPDATE members SET name = $1 WHERE id = $2")) {
        const name = String(params[0]);
        const id = Number(params[1]);
        const teamNum = Number(params[2]);
        const row = members.find(
          (m) => m.id === id && m.team_number === teamNum,
        );
        if (!row) {
          return { rows: [] as R[], rowCount: 0 };
        }
        row.name = name;
        return { rows: [{ ...row }] as unknown as R[], rowCount: 1 };
      }

      if (clean.startsWith("DELETE FROM members WHERE id = $1")) {
        const id = Number(params[0]);
        const teamNum = Number(params[1]);
        const idx = members.findIndex(
          (m) => m.id === id && m.team_number === teamNum,
        );
        if (idx < 0) {
          return { rows: [] as R[], rowCount: 0 };
        }
        members.splice(idx, 1);
        return { rows: [{ id }] as unknown as R[], rowCount: 1 };
      }

      throw new Error(`Unexpected SQL: ${clean}`);
    },
  };

  const deps: MemberServiceDeps = {
    runQuery: (fn) => fn(client),
    runTransaction: async (fn) => {
      const prev = lockChain;
      let release!: () => void;
      lockChain = new Promise<void>((res) => {
        release = res;
      });
      await prev;
      try {
        return await fn(client);
      } finally {
        release();
      }
    },
    getDefaultNameTemplate: () => "Team {number}",
    invalidateCaches,
    broadcastUpdates,
  };

  return { teams, members, deps, invalidateCaches, broadcastUpdates };
}

describe("team member validation and service persistence", () => {
  it("validates whitespace, empty names, symbols, Arabic script, and canonical duplicate keys", () => {
    expect(validateMemberNameFormat("").ok).toBe(false);
    expect(validateMemberNameFormat("   ").ok).toBe(false);
    expect(validateMemberNameFormat("A").ok).toBe(false);
    expect(validateMemberNameFormat("1234").ok).toBe(false);
    expect(validateMemberNameFormat("<script>").ok).toBe(false);

    expect(validateMemberNameFormat("  Lina   Benali  ")).toEqual({
      ok: true,
      normalizedName: "Lina Benali",
    });
    expect(validateMemberNameFormat("  طارق بن علي ")).toEqual({
      ok: true,
      normalizedName: "طارق بن علي",
    });

    expect(canonicalMemberNameKey("Émilie  Dupont")).toBe(
      canonicalMemberNameKey("emilie dupont"),
    );
  });

  it("adds, edits (preserving id), removes, prevents duplicates, and syncs caches/broadcasts", async () => {
    const db = createFakeMemberDb();

    // Add member (trims extra spaces)
    const added = await addTeamMemberWithDeps(
      { teamNumber: 1, rawName: "  Amine   Mansouri  " },
      db.deps,
    );
    expect(added.ok).toBe(true);
    if (added.ok) {
      expect(added.member.name).toBe("Amine Mansouri");
      expect(added.members.map((m) => m.name)).toEqual([
        "Alice",
        "Bob",
        "Amine Mansouri",
      ]);
    }
    expect(db.invalidateCaches).toHaveBeenCalledWith([1]);
    expect(db.broadcastUpdates).toHaveBeenCalledWith(1);

    // Duplicate (case/accent/whitespace) in same team rejected with 409
    const dupSameTeam = await addTeamMemberWithDeps(
      { teamNumber: 1, rawName: "alice" },
      db.deps,
    );
    expect(dupSameTeam).toEqual({
      ok: false,
      status: 409,
      error: "This member is already in the team.",
    });

    // Same name IS allowed in a different team (Team 2)
    const sameInOtherTeam = await addTeamMemberWithDeps(
      { teamNumber: 2, rawName: "Alice" },
      db.deps,
    );
    expect(sameInOtherTeam.ok).toBe(true);

    // Edit member name in-place preserves ID (#11 Bob -> Bob Jr) and team data
    const edited = await updateTeamMemberWithDeps(
      { teamNumber: 1, memberId: 11, rawName: "  Bob   Junior " },
      db.deps,
    );
    expect(edited.ok).toBe(true);
    if (edited.ok) {
      expect(edited.member).toEqual({
        id: 11,
        teamNumber: 1,
        name: "Bob Junior",
      });
    }

    // Cannot edit a member belonging to another team
    const crossTeamEdit = await updateTeamMemberWithDeps(
      { teamNumber: 1, memberId: 20, rawName: "Hacked" },
      db.deps,
    );
    expect(crossTeamEdit).toEqual({
      ok: false,
      status: 404,
      error: "Member not found in this team.",
    });

    // Remove member
    const removed = await removeTeamMemberWithDeps(
      { teamNumber: 1, memberId: 11 },
      db.deps,
    );
    expect(removed).toEqual({
      ok: true,
      removedMemberId: 11,
      members: [
        { id: 10, teamNumber: 1, name: "Alice" },
        expect.objectContaining({ teamNumber: 1, name: "Amine Mansouri" }),
      ],
    });

    // Existing teams remain intact
    const snapshot = await listTeamsWithMembersWithDeps(db.deps);
    expect(snapshot.teams.map((t) => ({ number: t.number, name: t.name }))).toEqual([
      { number: 1, name: "Pioneers" },
      { number: 2, name: "Titans" },
    ]);
  });

  it("handles concurrent additions of the same member name cleanly without duplicates", async () => {
    const db = createFakeMemberDb();
    const [r1, r2] = await Promise.all([
      addTeamMemberWithDeps({ teamNumber: 1, rawName: "Yasmine" }, db.deps),
      addTeamMemberWithDeps({ teamNumber: 1, rawName: "yasmine" }, db.deps),
    ]);

    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    const failed = r1.ok ? r2 : r1;
    expect(failed).toMatchObject({ ok: false, status: 409 });
  });
});

describe("API authorization, organizer UI, and participant sync", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("blocks unauthenticated (401) and participant (403) callers on all member management endpoints", async () => {
    let session:
      | { role: "tech"; teamNumber: null }
      | { role: "team"; teamNumber: number }
      | null = null;

    vi.doMock("server-only", () => ({}));
    vi.doMock("@/lib/auth/session", () => ({
      requireTechSession: async () => {
        if (!session) {
          return {
            ok: false,
            response: new Response(JSON.stringify({ error: "Unauthorized" }), {
              status: 401,
            }),
          };
        }
        if (session.role !== "tech") {
          return {
            ok: false,
            response: new Response(JSON.stringify({ error: "Forbidden" }), {
              status: 403,
            }),
          };
        }
        return { ok: true, session };
      },
    }));
    vi.doMock("@/lib/teams/memberService", () => ({
      listTeamsWithMembers: vi.fn(async () => ({
        defaultNameTemplate: "Team {number}",
        teams: [{ number: 1, name: "Pioneers", members: [] }],
      })),
      addTeamMember: vi.fn(async (teamNumber: number, name: string) => ({
        ok: true,
        member: { id: 99, teamNumber, name },
        members: [{ id: 99, teamNumber, name }],
      })),
      updateTeamMember: vi.fn(
        async (teamNumber: number, id: number, name: string) => ({
          ok: true,
          member: { id, teamNumber, name },
          members: [{ id, teamNumber, name }],
        }),
      ),
      removeTeamMember: vi.fn(async (_teamNumber: number, id: number) => ({
        ok: true,
        removedMemberId: id,
        members: [],
      })),
    }));

    const { GET: getTeams } = await import("@/app/api/tech/teams/route");
    const { POST: postMember } = await import(
      "@/app/api/tech/teams/[number]/members/route"
    );
    const { PATCH: patchMember, DELETE: deleteMember } = await import(
      "@/app/api/tech/teams/[number]/members/[memberId]/route"
    );

    const ctx1 = { params: Promise.resolve({ number: "1" }) };
    const ctxItem = { params: Promise.resolve({ number: "1", memberId: "10" }) };

    // Unauthenticated -> 401
    expect((await getTeams()).status).toBe(401);
    expect(
      (
        await postMember(
          new Request("http://localhost/api/tech/teams/1/members", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Ali" }),
          }),
          ctx1,
        )
      ).status,
    ).toBe(401);

    // Participant -> 403
    session = { role: "team", teamNumber: 1 };
    expect((await getTeams()).status).toBe(403);
    expect(
      (
        await patchMember(
          new Request("http://localhost/api/tech/teams/1/members/10", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Ali" }),
          }),
          ctxItem,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await deleteMember(
          new Request("http://localhost/api/tech/teams/1/members/10", {
            method: "DELETE",
          }),
          ctxItem,
        )
      ).status,
    ).toBe(403);

    // Technical Team -> succeeds (and validates IDs cleanly)
    session = { role: "tech", teamNumber: null };
    expect((await getTeams()).status).toBe(200);
    expect(
      (
        await postMember(
          new Request("http://localhost/api/tech/teams/1/members", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Ali" }),
          }),
          ctx1,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await patchMember(
          new Request("http://localhost/api/tech/teams/1/members/abc", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Ali" }),
          }),
          { params: Promise.resolve({ number: "1", memberId: "abc" }) },
        )
      ).status,
    ).toBe(400);
  });

  it("renders TeamManagementView with team search, member search, add/edit/remove actions, and shows updated members on participant view", async () => {
    vi.doMock("next/link", () => ({
      default: ({
        href,
        children,
      }: {
        href: string;
        children: React.ReactNode;
      }) => React.createElement("a", { href }, children),
    }));
    vi.doMock("@/lib/supabase/realtimeClient", () => ({
      useRealtimeChannel: () => "live" as const,
    }));

    const { TeamManagementView } = await import(
      "@/components/tech/TeamManagementView"
    );

    const html = renderToStaticMarkup(
      React.createElement(TeamManagementView, {
        previewOnly: true,
        initialData: {
          defaultNameTemplate: "Team {number}",
          teams: [
            {
              number: 1,
              name: "Pioneers",
              members: [
                { id: 10, teamNumber: 1, name: "Alice" },
                { id: 11, teamNumber: 1, name: "Bob" },
              ],
            },
            {
              number: 2,
              name: "Titans",
              members: [{ id: 20, teamNumber: 2, name: "Carol" }],
            },
          ],
        },
      }),
    );

    expect(html).toContain("Team Management");
    expect(html).toContain("Search teams");
    expect(html).toContain("Search members");
    expect(html).toContain("1 · Pioneers");
    expect(html).toContain("2 · Titans");
    expect(html).toContain("Alice");
    expect(html).toContain("Bob");
    expect(html).toContain("Add member");
    expect(html).toContain("Edit");
    expect(html).toContain("Remove");
    expect(html).toContain('href="/tech/teams/1"');

    // Participant TeamDashboard reflects updated members without exposing organizer management actions
    vi.doMock("next/navigation", () => ({
      useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    }));
    const { TeamDashboard } = await import("@/components/team/TeamDashboard");
    const teamHtml = renderToStaticMarkup(
      React.createElement(TeamDashboard, {
        previewOnly: true,
        initialData: {
          eventName: "HackIn9",
          labels: {
            currency_short: "HP",
            currency_name: "Hack Points",
            team: "Team",
          },
          team: { number: 1, name: "Pioneers" },
          members: [
            { id: 10, name: "Alice" },
            { id: 12, name: "Amine Mansouri" },
          ],
          total: 20,
          activities: [],
          otherEntries: [],
          presentationOrder: null,
        },
      }),
    );

    expect(teamHtml).toContain("Alice, Amine Mansouri");
    expect(teamHtml).not.toContain("Add member");
    expect(teamHtml).not.toContain("Remove member");
  });
});
