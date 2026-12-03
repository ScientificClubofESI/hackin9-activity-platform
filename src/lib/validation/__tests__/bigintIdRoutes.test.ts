import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TxClient, TxQueryResult } from "@/lib/movements/cancellations";

vi.mock("server-only", () => ({}));

const mockValidateCheckinMember = vi.fn<(...args: unknown[]) => Promise<unknown>>(
  async () => ({ activity: { id: "on_time_checkin" } }),
);
const mockCancelCheckinValidation = vi.fn<(...args: unknown[]) => Promise<unknown>>(
  async () => ({ activity: { id: "on_time_checkin" } }),
);
const mockCancelMovement = vi.fn<(...args: unknown[]) => Promise<unknown>>(
  async () => ({
    cancelledIds: [12],
    affectedTeams: [1],
    transferId: null,
  }),
);
const mockCorrectMovement = vi.fn<(...args: unknown[]) => Promise<unknown>>(
  async () => ({
    cancelledId: 12,
    replacementId: 13,
    teamNumber: 1,
  }),
);
const mockGetTransfersSnapshot = vi.fn<(...args: unknown[]) => Promise<unknown>>(
  async () => ({
    transfers: [],
    teams: [],
  }),
);

vi.mock("@/lib/auth/session", () => ({
  requireTechSession: async () => ({
    ok: true,
    session: { role: "tech", teamNumber: null },
  }),
}));

vi.mock("@/lib/activities/checkinService", () => ({
  validateCheckinMember: (...args: unknown[]) => mockValidateCheckinMember(...args),
  cancelCheckinValidation: (...args: unknown[]) =>
    mockCancelCheckinValidation(...args),
}));

vi.mock("@/lib/movements", async () => {
  const actual = await vi.importActual<typeof import("@/lib/movements")>(
    "@/lib/movements",
  );
  return {
    ...actual,
    cancelMovement: (...args: unknown[]) => mockCancelMovement(...args),
    correctMovement: (...args: unknown[]) => mockCorrectMovement(...args),
  };
});

vi.mock("@/lib/transfers/service", () => ({
  getTransfersSnapshot: (...args: unknown[]) => mockGetTransfersSnapshot(...args),
}));

function makePostRequest(url: string, body: unknown) {
  return new Request(`http://localhost:3000${url}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("normalizeBigintId helper", () => {
  it("normalizes positive integers and digit-only strings, and rejects invalid inputs", async () => {
    const { normalizeBigintId } = await import("@/lib/validation/ids");

    expect(normalizeBigintId(12)).toBe(12);
    expect(normalizeBigintId("12")).toBe(12);
    expect(normalizeBigintId(" 42 ")).toBe(42);

    for (const invalid of [
      0,
      "0",
      -5,
      "-5",
      1.5,
      "12.3",
      "1e5",
      "",
      "   ",
      "abc",
      "+12",
      "12px",
      "9007199254740992",
      null,
      undefined,
      {},
    ]) {
      expect(normalizeBigintId(invalid)).toBeNull();
    }
  });
});

describe("bigint ID handling across route handlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("POST /api/tech/activities/[id]/checkin/validate", () => {
    it("accepts string and number memberId, normalizing to number", async () => {
      const { POST } = await import(
        "@/app/api/tech/activities/[id]/checkin/validate/route"
      );

      for (const memberId of ["12", 12]) {
        const res = await POST(
          makePostRequest("/api/tech/activities/on_time_checkin/checkin/validate", {
            organizer: "Alice",
            teamNumber: 1,
            memberId,
          }),
          { params: Promise.resolve({ id: "on_time_checkin" }) },
        );
        expect(res.status).toBe(201);
      }

      expect(mockValidateCheckinMember).toHaveBeenNthCalledWith(
        1,
        "on_time_checkin",
        1,
        12,
        "Alice",
      );
      expect(mockValidateCheckinMember).toHaveBeenNthCalledWith(
        2,
        "on_time_checkin",
        1,
        12,
        "Alice",
      );
    });

    it("rejects invalid memberId values with 400", async () => {
      const { POST } = await import(
        "@/app/api/tech/activities/[id]/checkin/validate/route"
      );

      for (const badId of ["0", -1, "1.5", "", "abc", "9007199254740992"]) {
        const res = await POST(
          makePostRequest("/api/tech/activities/on_time_checkin/checkin/validate", {
            organizer: "Alice",
            teamNumber: 1,
            memberId: badId,
          }),
          { params: Promise.resolve({ id: "on_time_checkin" }) },
        );
        expect(res.status).toBe(400);
      }
    });
  });

  describe("POST /api/tech/activities/[id]/checkin/cancel", () => {
    it("accepts string and number validationId, normalizing to number", async () => {
      const { POST } = await import(
        "@/app/api/tech/activities/[id]/checkin/cancel/route"
      );

      for (const validationId of ["42", 42]) {
        const res = await POST(
          makePostRequest("/api/tech/activities/on_time_checkin/checkin/cancel", {
            organizer: "Alice",
            validationId,
          }),
          { params: Promise.resolve({ id: "on_time_checkin" }) },
        );
        expect(res.status).toBe(200);
      }

      expect(mockCancelCheckinValidation).toHaveBeenNthCalledWith(
        1,
        "on_time_checkin",
        42,
        "Alice",
      );
      expect(mockCancelCheckinValidation).toHaveBeenNthCalledWith(
        2,
        "on_time_checkin",
        42,
        "Alice",
      );
    });

    it("rejects invalid validationId with 400", async () => {
      const { POST } = await import(
        "@/app/api/tech/activities/[id]/checkin/cancel/route"
      );

      for (const badId of [0, "-3", "12.5", "", "nope"]) {
        const res = await POST(
          makePostRequest("/api/tech/activities/on_time_checkin/checkin/cancel", {
            organizer: "Alice",
            validationId: badId,
          }),
          { params: Promise.resolve({ id: "on_time_checkin" }) },
        );
        expect(res.status).toBe(400);
      }
    });
  });

  describe("POST /api/tech/movements/cancel", () => {
    it("accepts string and number movementId, normalizing to number", async () => {
      const { POST } = await import("@/app/api/tech/movements/cancel/route");

      for (const movementId of ["105", 105]) {
        const res = await POST(
          makePostRequest("/api/tech/movements/cancel", {
            movementId,
            organizer: "Alice",
          }),
        );
        expect(res.status).toBe(200);
      }

      expect(mockCancelMovement).toHaveBeenNthCalledWith(1, {
        movementId: 105,
        organizer: "Alice",
      });
      expect(mockCancelMovement).toHaveBeenNthCalledWith(2, {
        movementId: 105,
        organizer: "Alice",
      });
    });

    it("rejects invalid movementId with 400", async () => {
      const { POST } = await import("@/app/api/tech/movements/cancel/route");

      for (const badId of [0, -10, "3.14", "", "bad"]) {
        const res = await POST(
          makePostRequest("/api/tech/movements/cancel", {
            movementId: badId,
            organizer: "Alice",
          }),
        );
        expect(res.status).toBe(400);
      }
    });
  });

  describe("POST /api/tech/movements/correct", () => {
    it("accepts string and number movementId, normalizing to number", async () => {
      const { POST } = await import("@/app/api/tech/movements/correct/route");

      for (const movementId of ["200", 200]) {
        const res = await POST(
          makePostRequest("/api/tech/movements/correct", {
            movementId,
            points: 25,
            label: "Adjusted score",
            organizer: "Alice",
          }),
        );
        expect(res.status).toBe(200);
      }

      expect(mockCorrectMovement).toHaveBeenNthCalledWith(1, {
        movementId: 200,
        points: 25,
        label: "Adjusted score",
        organizer: "Alice",
      });
      expect(mockCorrectMovement).toHaveBeenNthCalledWith(2, {
        movementId: 200,
        points: 25,
        label: "Adjusted score",
        organizer: "Alice",
      });
    });

    it("rejects invalid movementId with 400", async () => {
      const { POST } = await import("@/app/api/tech/movements/correct/route");

      for (const badId of [0, "-1", "2.5", "", "abc"]) {
        const res = await POST(
          makePostRequest("/api/tech/movements/correct", {
            movementId: badId,
            points: 25,
            organizer: "Alice",
          }),
        );
        expect(res.status).toBe(400);
      }
    });
  });

  describe("POST /api/tech/transfers/cancel", () => {
    it("accepts string and number movementId, normalizing to number", async () => {
      const { POST } = await import("@/app/api/tech/transfers/cancel/route");

      for (const movementId of ["333", 333]) {
        const res = await POST(
          makePostRequest("/api/tech/transfers/cancel", {
            movementId,
            organizer: "Alice",
          }),
        );
        expect(res.status).toBe(200);
      }

      expect(mockCancelMovement).toHaveBeenNthCalledWith(1, {
        movementId: 333,
        organizer: "Alice",
      });
      expect(mockCancelMovement).toHaveBeenNthCalledWith(2, {
        movementId: 333,
        organizer: "Alice",
      });
    });

    it("rejects invalid movementId with 400", async () => {
      const { POST } = await import("@/app/api/tech/transfers/cancel/route");

      for (const badId of [0, "-2", "1.1", "", "xyz"]) {
        const res = await POST(
          makePostRequest("/api/tech/transfers/cancel", {
            movementId: badId,
            organizer: "Alice",
          }),
        );
        expect(res.status).toBe(400);
      }
    });
  });

  describe("pg bigint string normalization in checkinState", () => {
    it("normalizes pg bigint string ids and matches validations cleanly", async () => {
      const { loadCheckinSnapshot } = await import(
        "@/lib/activities/checkinState"
      );

      const fakeTx: TxClient = {
        async query<T = Record<string, unknown>>(
          sql: string,
        ): Promise<TxQueryResult<T>> {
          if (sql.includes("FROM activities")) {
            return {
              rows: [
                {
                  id: "on_time_checkin",
                  name: "On-Time Check-in",
                  rule_type: "member_validation",
                  params: {
                    participation_points: 10,
                    min_validated_members: 1,
                    absence_points: 0,
                    completion_bonus: { top_n: 3, points: 5 },
                  },
                  min_points: 0,
                  max_points: 15,
                  status: "open",
                  finished_at: null,
                },
              ] as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM teams")) {
            return { rows: [{ number: 1, name: "Alpha" }] as T[], rowCount: 1 };
          }
          if (sql.includes("FROM members")) {
            return {
              rows: [{ id: "12", team_number: 1, name: "Member A" }] as T[],
              rowCount: 1,
            };
          }
          if (sql.includes("FROM checkin_validations")) {
            return {
              rows: [
                {
                  id: "42",
                  team_number: 1,
                  member_id: "12",
                  validated_at: "2026-12-03T09:00:00Z",
                  validated_by: "Alice",
                  cancelled: false,
                },
              ] as T[],
              rowCount: 1,
            };
          }
          return { rows: [] as T[], rowCount: 0 };
        },
      };

      const snapshot = await loadCheckinSnapshot(fakeTx, "on_time_checkin");
      const member = snapshot.standings[0].members[0];
      expect(member.id).toBe(12);
      expect(typeof member.id).toBe("number");
      expect(member.validated).toBe(true);
      expect(member.validationId).toBe(42);
      expect(typeof member.validationId).toBe("number");
    });
  });
});
