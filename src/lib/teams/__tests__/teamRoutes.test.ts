import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));

let currentSession:
  | { role: "team"; teamNumber: number }
  | { role: "tech"; teamNumber: null }
  | null = null;
let mockNeedsSetup = true;

const mockClaimTeamName = vi.fn(
  async (teamNumber: number, rawName: string) => ({
    ok: true as const,
    team: { number: teamNumber, name: rawName.trim() },
  }),
);
const mockUpdateOwnTeamName = vi.fn(
  async (
    teamNumber: number,
    rawName: string,
    _expectedCurrentName?: string,
  ) => {
    void _expectedCurrentName;
    return {
      ok: true as const,
      team: { number: teamNumber, name: rawName.trim() },
    };
  },
);
const mockTechRenameTeam = vi.fn(
  async (teamNumber: number, rawName: string) => ({
    ok: true as const,
    team: { number: teamNumber, name: rawName.trim() },
  }),
);
const mockTechResetTeamName = vi.fn(async (teamNumber: number) => ({
  ok: true as const,
  team: { number: teamNumber, name: `Team ${teamNumber}` },
}));

vi.mock("@/lib/auth/session", () => ({
  requireSession: async () =>
    currentSession
      ? { ok: true as const, session: currentSession }
      : {
          ok: false as const,
          response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
        },
  requireTeamSession: async () => {
    if (!currentSession) {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
      };
    }
    if (currentSession.role !== "team") {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
      };
    }
    return { ok: true as const, session: currentSession };
  },
  requireTechSession: async () => {
    if (!currentSession) {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
      };
    }
    if (currentSession.role !== "tech") {
      return {
        ok: false as const,
        response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
      };
    }
    return { ok: true as const, session: currentSession };
  },
  setSessionCookie: vi.fn(async () => undefined),
}));

vi.mock("@/lib/teams/nameService", () => ({
  claimTeamName: (...args: [number, string]) => mockClaimTeamName(...args),
  updateOwnTeamName: (...args: [number, string, string?]) =>
    mockUpdateOwnTeamName(...args),
  techRenameTeam: (...args: [number, string]) => mockTechRenameTeam(...args),
  techResetTeamName: (...args: [number]) => mockTechResetTeamName(...args),
}));

vi.mock("@/lib/teams/teamStatus", () => ({
  getTeamNamingStatus: async (teamNumber: number) => ({
    number: teamNumber,
    name: mockNeedsSetup ? `Team ${teamNumber}` : "Alpha",
    defaultNameTemplate: "Team {number}",
    needsSetup: mockNeedsSetup,
  }),
}));

vi.mock("@/lib/auth/loginService", () => ({
  loginWithConfig: async (target: "tech" | number) => ({
    ok: true as const,
    session:
      target === "tech"
        ? { role: "tech" as const, teamNumber: null }
        : { role: "team" as const, teamNumber: target },
  }),
}));

describe("team naming API route handlers", () => {
  beforeEach(() => {
    currentSession = null;
    mockNeedsSetup = true;
    mockClaimTeamName.mockClear();
    mockUpdateOwnTeamName.mockClear();
    mockTechRenameTeam.mockClear();
    mockTechResetTeamName.mockClear();
  });

  it("POST and PATCH /api/team/name ignore forged teamNumber, enforce team session, and pass expectedCurrentName", async () => {
    const { POST, PATCH } = await import("@/app/api/team/name/route");

    currentSession = { role: "team", teamNumber: 3 };
    const req = new Request("http://localhost:3000/api/team/name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ teamNumber: 1, name: "Pioneers" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockClaimTeamName).toHaveBeenCalledTimes(1);
    expect(mockClaimTeamName).toHaveBeenCalledWith(3, "Pioneers");

    // Unauthenticated & tech users cannot call PATCH /api/team/name
    currentSession = null;
    const unauthPatch = await PATCH(
      new Request("http://localhost:3000/api/team/name", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Orion" }),
      }),
    );
    expect(unauthPatch.status).toBe(401);

    currentSession = { role: "tech", teamNumber: null };
    const techPatch = await PATCH(
      new Request("http://localhost:3000/api/team/name", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teamNumber: 3, name: "Orion" }),
      }),
    );
    expect(techPatch.status).toBe(403);

    // Authenticated team 3 updates only team 3 even if body attempts to forge teamNumber: 1
    currentSession = { role: "team", teamNumber: 3 };
    const teamPatch = await PATCH(
      new Request("http://localhost:3000/api/team/name", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamNumber: 1,
          name: "Orion",
          expectedCurrentName: "Pioneers",
        }),
      }),
    );
    expect(teamPatch.status).toBe(200);
    expect(mockUpdateOwnTeamName).toHaveBeenCalledTimes(1);
    expect(mockUpdateOwnTeamName).toHaveBeenCalledWith(
      3,
      "Orion",
      "Pioneers",
    );
  });

  it("POST /api/auth/login and GET /api/auth/me expose needsSetup according to team DB status", async () => {
    const loginPost = (await import("@/app/api/auth/login/route")).POST;
    const meGet = (await import("@/app/api/auth/me/route")).GET;

    mockNeedsSetup = true;
    const res1 = await loginPost(
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: 2, code: "2222" }),
      }),
    );
    expect(await res1.json()).toEqual({
      role: "team",
      teamNumber: 2,
      needsSetup: true,
    });

    currentSession = { role: "team", teamNumber: 2 };
    const me1 = await meGet();
    expect(await me1.json()).toEqual({
      authenticated: true,
      role: "team",
      teamNumber: 2,
      needsSetup: true,
    });

    mockNeedsSetup = false;
    const me2 = await meGet();
    expect(await me2.json()).toEqual({
      authenticated: true,
      role: "team",
      teamNumber: 2,
      needsSetup: false,
    });
  });

  it("validates tech rename/reset-name path params cleanly", async () => {
    const renamePost = (
      await import("@/app/api/tech/teams/[number]/rename/route")
    ).POST;
    const resetPost = (
      await import("@/app/api/tech/teams/[number]/reset-name/route")
    ).POST;

    currentSession = { role: "tech", teamNumber: null };

    const badRename = await renamePost(
      new Request("http://localhost:3000/api/tech/teams/abc/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Alpha" }),
      }),
      { params: Promise.resolve({ number: "abc" }) },
    );
    expect(badRename.status).toBe(400);

    const okRename = await renamePost(
      new Request("http://localhost:3000/api/tech/teams/5/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Orion" }),
      }),
      { params: Promise.resolve({ number: "5" }) },
    );
    expect(okRename.status).toBe(200);
    expect(mockTechRenameTeam).toHaveBeenCalledWith(5, "Orion");

    const okReset = await resetPost(
      new Request("http://localhost:3000/api/tech/teams/5/reset-name", {
        method: "POST",
      }),
      { params: Promise.resolve({ number: "5" }) },
    );
    expect(okReset.status).toBe(200);
    expect(mockTechResetTeamName).toHaveBeenCalledWith(5);
  });
});
