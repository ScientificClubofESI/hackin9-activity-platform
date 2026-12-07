import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  claimTeamNameWithDeps,
  resetTeamNameRateLimiterForTests,
  techRenameTeamWithDeps,
  techResetTeamNameWithDeps,
  updateOwnTeamNameWithDeps,
  type TeamNameServiceDeps,
  type TeamNameTxClient,
} from "@/lib/teams/nameService";
import {
  canonicalTeamNameKey,
  checkReservedTeamName,
  validateTeamNameFormat,
} from "@/lib/teams/nameValidation";

function createFakeTeamStore(initial: Array<{ number: number; name: string }>) {
  const rows = initial.map((r) => ({ ...r }));
  let activeLockQueue: Promise<void> = Promise.resolve();
  let lockAcquiredCount = 0;

  const invalidateCaches = vi.fn();
  const broadcastUpdate = vi.fn(async () => undefined);

  const deps: TeamNameServiceDeps = {
    async runTransaction<T>(fn: (client: TeamNameTxClient) => Promise<T>): Promise<T> {
      // Serialize concurrent transactions just like pg_advisory_xact_lock + FOR UPDATE.
      const prev = activeLockQueue;
      let release!: () => void;
      activeLockQueue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;

      const snapshot = rows.map((r) => ({ ...r }));
      try {
        const client: TeamNameTxClient = {
          async query<R = Record<string, unknown>>(text: string, values?: unknown[]) {
            if (text.includes("pg_advisory_xact_lock")) {
              lockAcquiredCount += 1;
              return { rows: [] as R[], rowCount: 0 };
            }
            if (text.includes("SELECT number, name FROM teams")) {
              return {
                rows: rows.map((r) => ({ ...r })) as unknown as R[],
                rowCount: rows.length,
              };
            }
            if (text.startsWith("UPDATE teams SET name")) {
              const nextName = String(values?.[0] ?? "");
              const teamNum = Number(values?.[1] ?? 0);
              const target = rows.find((r) => r.number === teamNum);
              if (target) target.name = nextName;
              return { rows: [] as R[], rowCount: target ? 1 : 0 };
            }
            return { rows: [] as R[], rowCount: 0 };
          },
        };
        return await fn(client);
      } catch (err) {
        rows.splice(0, rows.length, ...snapshot);
        throw err;
      } finally {
        release();
      }
    },
    getTeamSettings: () => ({
      teamNumbers: [1, 2, 3, 4],
      defaultNameTemplate: "Team {number}",
      technicalTeamLabel: "technical team",
    }),
    invalidateCaches,
    broadcastUpdate,
  };

  return {
    rows,
    deps,
    invalidateCaches,
    broadcastUpdate,
    getLockCount: () => lockAcquiredCount,
  };
}

describe("team name validation and service", () => {
  beforeEach(() => {
    resetTeamNameRateLimiterForTests();
  });

  it("validates Latin and Arabic names, code-point lengths, and character rules", () => {
    // Minimum and maximum length (Unicode code points)
    expect(validateTeamNameFormat("A").ok).toBe(false);
    expect(validateTeamNameFormat("AB")).toMatchObject({
      ok: true,
      normalizedName: "AB",
      length: 2,
    });
    expect(validateTeamNameFormat("A".repeat(30)).ok).toBe(true);
    expect(validateTeamNameFormat("A".repeat(31)).ok).toBe(false);

    // Collapses repeated spaces & NFC-normalizes
    expect(validateTeamNameFormat("  Pioneers   9  ")).toMatchObject({
      ok: true,
      normalizedName: "Pioneers 9",
    });

    // Arabic RTL script + digits + allowed punctuation
    expect(validateTeamNameFormat("فريق النور 1")).toMatchObject({
      ok: true,
      normalizedName: "فريق النور 1",
    });
    expect(validateTeamNameFormat("Byte_Runners & Co.!")).toMatchObject({
      ok: true,
      normalizedName: "Byte_Runners & Co.!",
    });

    // Rejects markup/control, digits-only, and punctuation-only
    expect(validateTeamNameFormat("<script>").ok).toBe(false);
    expect(validateTeamNameFormat("Alpha\nBeta").ok).toBe(false);
    expect(validateTeamNameFormat("12345").ok).toBe(false);
    expect(validateTeamNameFormat("--- _ .").ok).toBe(false);

    // Accent- & case-insensitive canonical key
    expect(canonicalTeamNameKey("Équipe Alpha")).toBe(
      canonicalTeamNameKey("equipe alpha"),
    );
  });

  it("rejects reserved placeholders, tech labels, and accent/case duplicates", () => {
    const ctx = {
      teamNumbers: [1, 2, 3],
      defaultNameTemplate: "Team {number}",
      technicalTeamLabel: "technical team",
      existingTeams: [
        { number: 1, name: "Team 1" },
        { number: 2, name: "Équipe Bravo" },
        { number: 3, name: "Team 3" },
      ],
      excludeTeamNumber: 1,
    };

    expect(checkReservedTeamName("Team 2", ctx)).toMatchObject({
      ok: false,
      reason: "reserved",
    });
    expect(checkReservedTeamName("TECHNICAL TEAM", ctx)).toMatchObject({
      ok: false,
      reason: "reserved",
    });
    expect(checkReservedTeamName("equipe bravo", ctx)).toMatchObject({
      ok: false,
      reason: "taken",
    });
    expect(checkReservedTeamName("Pioneers", ctx)).toEqual({ ok: true });
  });

  it("claims name once in serialized transaction, invalidates caches, and broadcasts without payload", async () => {
    const store = createFakeTeamStore([
      { number: 1, name: "Team 1" },
      { number: 2, name: "Team 2" },
    ]);

    const res = await claimTeamNameWithDeps(
      { teamNumber: 1, rawName: "  Pioneers   DZ " },
      store.deps,
    );
    expect(res).toEqual({
      ok: true,
      team: { number: 1, name: "Pioneers DZ" },
    });
    expect(store.getLockCount()).toBe(1);
    expect(store.rows[0].name).toBe("Pioneers DZ");
    expect(store.invalidateCaches).toHaveBeenCalledTimes(1);
    expect(store.broadcastUpdate).toHaveBeenCalledTimes(1);
    expect(store.broadcastUpdate).toHaveBeenCalledWith();

    // Second claim by already-named team -> 409
    const second = await claimTeamNameWithDeps(
      { teamNumber: 1, rawName: "Other Name" },
      store.deps,
    );
    expect(second).toEqual({
      ok: false,
      status: 409,
      error: "Your team name is already set",
    });
  });

  it("serializes concurrent claims for the same name so only one succeeds", async () => {
    const store = createFakeTeamStore([
      { number: 1, name: "Team 1" },
      { number: 2, name: "Team 2" },
    ]);

    const [r1, r2] = await Promise.all([
      claimTeamNameWithDeps({ teamNumber: 1, rawName: "Étoiles" }, store.deps),
      claimTeamNameWithDeps({ teamNumber: 2, rawName: "etoiles" }, store.deps),
    ]);

    expect([r1.ok, r2.ok].filter(Boolean)).toHaveLength(1);
    const failed = r1.ok ? r2 : r1;
    expect(failed).toEqual({
      ok: false,
      status: 409,
      error: "This name is already taken.",
    });
  });

  it("rate limits excessive self-naming attempts at 10 per minute", async () => {
    const store = createFakeTeamStore([
      { number: 1, name: "Team 1" },
    ]);

    for (let i = 0; i < 10; i++) {
      const attempt = await claimTeamNameWithDeps(
        { teamNumber: 1, rawName: "Team 1" }, // reserved -> 400 but consumes attempt
        { ...store.deps, now: () => 1_000_000 + i * 100 },
      );
      expect(attempt.ok).toBe(false);
      if (!attempt.ok) expect(attempt.status).toBe(400);
    }

    const blocked = await claimTeamNameWithDeps(
      { teamNumber: 1, rawName: "Valid Name" },
      { ...store.deps, now: () => 1_002_000 },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.status).toBe(429);
  });

  it("supports tech rename and reset-name while preserving uniqueness and broadcasting updates", async () => {
    const store = createFakeTeamStore([
      { number: 1, name: "Alpha" },
      { number: 2, name: "Bravo" },
    ]);

    // Collision with Team 2 fails with 409
    const collision = await techRenameTeamWithDeps(
      { teamNumber: 1, rawName: "bravo" },
      store.deps,
    );
    expect(collision).toEqual({
      ok: false,
      status: 409,
      error: "This name is already taken.",
    });

    // Valid rename works cleanly
    const renamed = await techRenameTeamWithDeps(
      { teamNumber: 1, rawName: "فريق القمة" },
      store.deps,
    );
    expect(renamed).toEqual({
      ok: true,
      team: { number: 1, name: "فريق القمة" },
    });
    expect(store.rows[0].name).toBe("فريق القمة");

    // Reset restores default placeholder
    const reset = await techResetTeamNameWithDeps({ teamNumber: 1 }, store.deps);
    expect(reset).toEqual({
      ok: true,
      team: { number: 1, name: "Team 1" },
    });
    expect(store.rows[0].name).toBe("Team 1");
    expect(store.invalidateCaches).toHaveBeenCalledTimes(2);
    expect(store.broadcastUpdate).toHaveBeenCalledTimes(2);
  });

  it("allows an authenticated team to update its own name, enforces uniqueness/validation, and prevents stale concurrent overwrites", async () => {
    const store = createFakeTeamStore([
      { number: 1, name: "Alpha" },
      { number: 2, name: "Bravo" },
    ]);

    // Empty, too short, and duplicate names fail
    const emptyRes = await updateOwnTeamNameWithDeps(
      { teamNumber: 1, rawName: "   ", expectedCurrentName: "Alpha" },
      store.deps,
    );
    expect(emptyRes).toMatchObject({ ok: false, status: 400 });

    const dupRes = await updateOwnTeamNameWithDeps(
      { teamNumber: 1, rawName: "BRAVO", expectedCurrentName: "Alpha" },
      store.deps,
    );
    expect(dupRes).toEqual({
      ok: false,
      status: 409,
      error: "This name is already taken.",
    });

    // Two concurrent updates from two tabs of Team 1 expecting "Alpha":
    // First commits "Orion", second gets 409 instead of silently overwriting "Orion".
    const [tab1, tab2] = await Promise.all([
      updateOwnTeamNameWithDeps(
        {
          teamNumber: 1,
          rawName: "  Orion  ",
          expectedCurrentName: "Alpha",
        },
        store.deps,
      ),
      updateOwnTeamNameWithDeps(
        {
          teamNumber: 1,
          rawName: "Nova",
          expectedCurrentName: "Alpha",
        },
        store.deps,
      ),
    ]);

    expect([tab1.ok, tab2.ok].filter(Boolean)).toHaveLength(1);
    const winner = tab1.ok ? tab1 : tab2;
    const stale = tab1.ok ? tab2 : tab1;
    expect(winner).toEqual({
      ok: true,
      team: { number: 1, name: "Orion" },
    });
    expect(stale).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(store.rows[0]).toEqual({ number: 1, name: "Orion" });
    expect(store.invalidateCaches).toHaveBeenCalledTimes(1);
    expect(store.broadcastUpdate).toHaveBeenCalledTimes(1);
  });
});
