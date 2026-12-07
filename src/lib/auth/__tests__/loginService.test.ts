import bcrypt from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { UI_TEXT } from "@/lib/i18n";
import { validateTechnicalPasswordPolicy } from "../technicalPassword";
import {
  evaluateLockState,
  executeLoginAttempt,
  resetTeamLoginAttempts,
  type AccessLockRow,
  type AccessStore,
} from "../loginService";

function createInMemoryStore(initial: {
  tech: AccessLockRow;
  teams: Record<number, AccessLockRow>;
}): { store: AccessStore; data: { tech: AccessLockRow; teams: Record<number, AccessLockRow> } } {
  const data = {
    tech: { ...initial.tech },
    teams: Object.fromEntries(
      Object.entries(initial.teams).map(([k, v]) => [Number(k), { ...v }]),
    ),
  };

  const store: AccessStore = {
    async getTargetRow(target) {
      if (target === "tech") return { ...data.tech };
      const row = data.teams[target];
      return row ? { ...row } : null;
    },
    async updateTargetLock(target, failedAttempts, lockedUntil) {
      if (target === "tech") {
        data.tech.failed_attempts = failedAttempts;
        data.tech.locked_until = lockedUntil;
      } else if (data.teams[target]) {
        data.teams[target].failed_attempts = failedAttempts;
        data.teams[target].locked_until = lockedUntil;
      }
    },
    async verifyCodeHash(plainCode, hash) {
      return plainCode === hash;
    },
  };

  return { store, data };
}

describe("auth lockout and reset service", () => {
  const cfg = {
    codeLength: 4,
    maxFailedAttempts: 5,
    lockoutMinutes: 2,
  };

  it("returns identical generic 401 error for unknown team, bad format, and wrong code", async () => {
    const { store } = createInMemoryStore({
      tech: { code_hash: "9999", failed_attempts: 0, locked_until: null },
      teams: {
        1: { code_hash: "1234", failed_attempts: 0, locked_until: null },
      },
    });

    const badLength = await executeLoginAttempt(
      { target: 1, code: "12", nowMs: 1_000_000 },
      cfg,
      store,
    );
    const unknownTeam = await executeLoginAttempt(
      { target: 99, code: "1234", nowMs: 1_000_000 },
      cfg,
      store,
    );
    const wrongCode = await executeLoginAttempt(
      { target: 1, code: "0000", nowMs: 1_000_000 },
      cfg,
      store,
    );

    expect(badLength).toEqual({
      ok: false,
      status: 401,
      error: UI_TEXT.access.invalidCodeError,
    });
    expect(unknownTeam).toEqual(badLength);
    expect(wrongCode).toEqual(badLength);
  });

  it("locks a team on the Nth failed attempt from config and blocks subsequent attempts until expiry", async () => {
    const { store, data } = createInMemoryStore({
      tech: { code_hash: "9999", failed_attempts: 0, locked_until: null },
      teams: {
        2: { code_hash: "2222", failed_attempts: 0, locked_until: null },
      },
    });

    const t0 = Date.UTC(2026, 5, 1, 10, 0, 0);
    for (let i = 1; i <= 4; i++) {
      const res = await executeLoginAttempt(
        { target: 2, code: "0000", nowMs: t0 },
        cfg,
        store,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(401);
      expect(data.teams[2].failed_attempts).toBe(i);
      expect(data.teams[2].locked_until).toBeNull();
    }

    const fifth = await executeLoginAttempt(
      { target: 2, code: "0000", nowMs: t0 },
      cfg,
      store,
    );
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.status).toBe(429);
    expect(data.teams[2].failed_attempts).toBe(5);
    expect(data.teams[2].locked_until).toBe(
      new Date(t0 + cfg.lockoutMinutes * 60_000).toISOString(),
    );

    // Even correct code is blocked while locked out
    const blockedValid = await executeLoginAttempt(
      { target: 2, code: "2222", nowMs: t0 + 30_000 },
      cfg,
      store,
    );
    expect(blockedValid.ok).toBe(false);
    if (!blockedValid.ok) expect(blockedValid.status).toBe(429);

    // After expiry, valid code succeeds and clears attempts
    const afterExpiry = await executeLoginAttempt(
      { target: 2, code: "2222", nowMs: t0 + cfg.lockoutMinutes * 60_000 + 1 },
      cfg,
      store,
    );
    expect(afterExpiry).toEqual({
      ok: true,
      session: { role: "team", teamNumber: 2 },
    });
    expect(data.teams[2].failed_attempts).toBe(0);
    expect(data.teams[2].locked_until).toBeNull();
  });

  it("applies the same config-driven lockout rules to technical_access", async () => {
    const { store, data } = createInMemoryStore({
      tech: { code_hash: "9999", failed_attempts: 4, locked_until: null },
      teams: {},
    });

    const t0 = Date.UTC(2026, 5, 1, 12, 0, 0);
    const locked = await executeLoginAttempt(
      { target: "tech", code: "0000", nowMs: t0 },
      cfg,
      store,
    );

    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.status).toBe(429);
    expect(data.tech.failed_attempts).toBe(5);
    expect(data.tech.locked_until).not.toBeNull();

    const state = evaluateLockState(data.tech, t0 + 10_000);
    expect(state.locked).toBe(true);
  });

  it("resets team login attempts cleanly for existing teams and returns false when missing", async () => {
    const updateCalls: Array<Record<string, unknown>> = [];
    const fakeAdmin = (existing: boolean) => ({
      from() {
        return {
          update(payload: Record<string, unknown>) {
            updateCalls.push(payload);
            return this;
          },
          eq() {
            return this;
          },
          select() {
            return this;
          },
          async maybeSingle() {
            return {
              data: existing ? { number: 3 } : null,
              error: null,
            };
          },
        };
      },
    });

    const ok = await resetTeamLoginAttempts(
      3,
      fakeAdmin(true) as unknown as Parameters<typeof resetTeamLoginAttempts>[1],
    );
    expect(ok).toBe(true);
    expect(updateCalls[0]).toEqual({ failed_attempts: 0, locked_until: null });

    const missing = await resetTeamLoginAttempts(
      999,
      fakeAdmin(false) as unknown as Parameters<typeof resetTeamLoginAttempts>[1],
    );
    expect(missing).toBe(false);
    expect(vi.isMockFunction(resetTeamLoginAttempts)).toBe(false);
  });

  it("authenticates Technical Team with bcrypt-hashed lowercase alphanumeric password 'cse19' and stronger passwords, keeps participant codes 4-digit numeric, and isolates roles", async () => {
    const techPass = "cse19";
    const strongTechPass = "HackIn9-Tech#2026";
    const participantCode = "4821";
    const [techHash, strongHash, teamHash] = await Promise.all([
      bcrypt.hash(techPass, 4),
      bcrypt.hash(strongTechPass, 4),
      bcrypt.hash(participantCode, 4),
    ]);

    const { store } = createInMemoryStore({
      tech: { code_hash: techHash, failed_attempts: 0, locked_until: null },
      teams: {
        1: { code_hash: teamHash, failed_attempts: 0, locked_until: null },
      },
    });
    store.verifyCodeHash = (plain, hash) => bcrypt.compare(plain, hash);

    // 1. Tech authenticates with exact 5-char lowercase alphanumeric password `cse19`
    const techOk = await executeLoginAttempt(
      { target: "tech", code: techPass, nowMs: 1_000_000 },
      cfg,
      store,
    );
    expect(techOk).toEqual({
      ok: true,
      session: { role: "tech", teamNumber: null },
    });
    expect(JSON.stringify(techOk)).not.toContain(techPass);
    expect(JSON.stringify(techOk)).not.toContain(techHash);

    // Longer passwords with uppercase/lowercase/special chars also continue working
    const { store: strongStore } = createInMemoryStore({
      tech: { code_hash: strongHash, failed_attempts: 0, locked_until: null },
      teams: {},
    });
    strongStore.verifyCodeHash = (plain, hash) => bcrypt.compare(plain, hash);
    await expect(
      executeLoginAttempt(
        { target: "tech", code: strongTechPass, nowMs: 1_000_000 },
        cfg,
        strongStore,
      ),
    ).resolves.toEqual({
      ok: true,
      session: { role: "tech", teamNumber: null },
    });

    // 2. Empty or invalid tech password is rejected cleanly without exposing credentials
    for (const badTech of ["", "   ", "WrongPass#2026!"]) {
      const res = await executeLoginAttempt(
        { target: "tech", code: badTech, nowMs: 1_000_000 },
        cfg,
        store,
      );
      expect(res).toEqual({
        ok: false,
        status: 401,
        error: UI_TEXT.access.invalidPasswordError,
      });
      expect(JSON.stringify(res)).not.toContain(techPass);
    }

    // 3. Participant credentials cannot authenticate as Technical Team
    const crossRoleAttempt = await executeLoginAttempt(
      { target: "tech", code: participantCode, nowMs: 1_000_000 },
      cfg,
      store,
    );
    expect(crossRoleAttempt).toEqual({
      ok: false,
      status: 401,
      error: UI_TEXT.access.invalidPasswordError,
    });

    // 4. Participant authentication remains 4-digit numeric and unchanged
    const teamBadAlpha = await executeLoginAttempt(
      { target: 1, code: "Ab12", nowMs: 1_000_000 },
      cfg,
      store,
    );
    expect(teamBadAlpha).toEqual({
      ok: false,
      status: 401,
      error: UI_TEXT.access.invalidCodeError,
    });

    const teamOk = await executeLoginAttempt(
      { target: 1, code: participantCode, nowMs: 1_000_000 },
      cfg,
      store,
    );
    expect(teamOk).toEqual({
      ok: true,
      session: { role: "team", teamNumber: 1 },
    });

    // 5. Provisioning policy requires 5+ non-numeric chars combining letters with digits/symbols
    expect(validateTechnicalPasswordPolicy("0000").ok).toBe(false);
    expect(validateTechnicalPasswordPolicy("12345").ok).toBe(false);
    expect(validateTechnicalPasswordPolicy("cs19").ok).toBe(false);
    expect(validateTechnicalPasswordPolicy(techPass)).toEqual({
      ok: true,
      normalized: techPass,
    });
    expect(validateTechnicalPasswordPolicy(strongTechPass)).toEqual({
      ok: true,
      normalized: strongTechPass,
    });
  });
});
