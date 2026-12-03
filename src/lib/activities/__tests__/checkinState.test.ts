import { describe, expect, it } from "vitest";
import type { TxClient } from "@/lib/movements/cancellations";
import { MovementError, mapPgError } from "@/lib/movements/errors";
import {
  cancelCheckinValidationInTx,
  loadCheckinSnapshot,
  validateCheckinMemberInTx,
} from "../checkinState";

interface FakeValidationRow {
  id: number;
  activity_id: string;
  team_number: number;
  member_id: number;
  validated_at: string;
  validated_by: string;
  cancelled: boolean;
}

function createFakeCheckinTx(options?: {
  status?: "open" | "finished";
  members?: Array<{ id: number; team_number: number; name: string }>;
  validations?: FakeValidationRow[];
  movements?: Array<{ team_number: number; points: number }>;
}): TxClient {
  const activity = {
    id: "on_time_checkin",
    name: "On-Time Check-in",
    rule_type: "member_validation" as const,
    params: {
      participation_points: 5,
      min_validated_members: 1,
      completion_bonus: { top_n: 3, points: 10 },
      absence_points: 0,
    },
    min_points: 0,
    max_points: 15,
    status: options?.status ?? ("open" as const),
    finished_at: options?.status === "finished" ? "2026-12-03T09:00:00Z" : null,
  };
  const teams = [
    { number: 1, name: "Team Alpha" },
    { number: 2, name: "Team Beta" },
  ];
  const members = options?.members ?? [
    { id: 11, team_number: 1, name: "Ali" },
    { id: 12, team_number: 1, name: "Sara" },
    { id: 21, team_number: 2, name: "Karim" },
  ];
  const validations: FakeValidationRow[] = [...(options?.validations ?? [])];
  const movements = options?.movements ?? [];
  let nextId = validations.reduce((acc, v) => Math.max(acc, v.id), 0) + 1;

  return {
    async query<T>(text: string, values: unknown[] = []) {
      if (text.includes("FROM activities")) {
        return {
          rows: (values[0] === activity.id ? [activity] : []) as T[],
          rowCount: values[0] === activity.id ? 1 : 0,
        };
      }
      if (text.includes("FROM teams")) {
        return { rows: teams as T[], rowCount: teams.length };
      }
      if (text.includes("FROM members WHERE id = $1")) {
        const found = members.find((m) => m.id === values[0]);
        return {
          rows: (found ? [{ id: found.id, team_number: found.team_number }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("FROM members ORDER BY")) {
        return { rows: members as T[], rowCount: members.length };
      }
      if (text.includes("FROM checkin_validations") && text.includes("NOT cancelled")) {
        const active = validations.filter(
          (v) => v.activity_id === values[0] && !v.cancelled,
        );
        return { rows: active as T[], rowCount: active.length };
      }
      if (text.includes("INSERT INTO checkin_validations")) {
        const [activityId, teamNumber, memberId, validatedBy] = values as [
          string,
          number,
          number,
          string,
        ];
        const duplicate = validations.find(
          (v) =>
            v.activity_id === activityId &&
            v.member_id === memberId &&
            !v.cancelled,
        );
        if (duplicate) {
          throw {
            code: "23505",
            constraint: "uq_checkin_member_active",
            message: "duplicate key value violates unique constraint \"uq_checkin_member_active\"",
          };
        }
        const row: FakeValidationRow = {
          id: nextId++,
          activity_id: activityId,
          team_number: teamNumber,
          member_id: memberId,
          validated_at: `2026-12-03T08:0${nextId}:00Z`,
          validated_by: validatedBy,
          cancelled: false,
        };
        validations.push(row);
        return { rows: [row] as T[], rowCount: 1 };
      }
      if (text.startsWith("UPDATE checkin_validations")) {
        const [validationId, activityId] = values as [number, string];
        const target = validations.find(
          (v) =>
            v.id === validationId && v.activity_id === activityId && !v.cancelled,
        );
        if (!target) {
          return { rows: [] as T[], rowCount: 0 };
        }
        target.cancelled = true;
        return { rows: [{ id: target.id }] as T[], rowCount: 1 };
      }
      if (text.includes("SELECT id, cancelled") && text.includes("FROM checkin_validations")) {
        const [validationId, activityId] = values as [number, string];
        const found = validations.find(
          (v) => v.id === validationId && v.activity_id === activityId,
        );
        return {
          rows: (found ? [{ id: found.id, cancelled: found.cancelled }] : []) as T[],
          rowCount: found ? 1 : 0,
        };
      }
      if (text.includes("FROM point_movements")) {
        return { rows: movements as T[], rowCount: movements.length };
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    },
  };
}

describe("checkinState transactions", () => {
  it("validates members, computes standings, and maps duplicate active validation cleanly", async () => {
    const tx = createFakeCheckinTx();

    await validateCheckinMemberInTx(tx, "on_time_checkin", 1, 11, "Hamza");
    await validateCheckinMemberInTx(tx, "on_time_checkin", 1, 12, "Hamza");

    const snapshot = await loadCheckinSnapshot(tx, "on_time_checkin");
    expect(snapshot.bonusAwardedCount).toBe(1);
    expect(snapshot.standings[0]).toMatchObject({
      teamNumber: 1,
      status: "complete",
      bonusRank: 1,
      points: 15,
    });

    await expect(
      validateCheckinMemberInTx(tx, "on_time_checkin", 1, 11, "Hamza"),
    ).rejects.toMatchObject({
      code: "23505",
    });

    try {
      await validateCheckinMemberInTx(tx, "on_time_checkin", 1, 11, "Hamza");
    } catch (err) {
      const mapped = mapPgError(err);
      expect(mapped).toBeInstanceOf(MovementError);
      expect(mapped.code).toBe("DUPLICATE_MEMBER_VALIDATION");
      expect(mapped.status).toBe(409);
      expect(mapped.message).toMatch(/already been validated/i);
    }
  });

  it("cancels validations while open and rejects mutations when finished", async () => {
    const tx = createFakeCheckinTx();
    const v1 = await validateCheckinMemberInTx(tx, "on_time_checkin", 2, 21, "Hamza");
    await cancelCheckinValidationInTx(tx, "on_time_checkin", v1.id);

    const snapshot = await loadCheckinSnapshot(tx, "on_time_checkin");
    expect(snapshot.bonusAwardedCount).toBe(0);
    expect(snapshot.standings[1].status).toBe("not_arrived");

    await expect(
      cancelCheckinValidationInTx(tx, "on_time_checkin", v1.id),
    ).rejects.toMatchObject({ code: "ALREADY_CANCELLED", status: 409 });

    const finishedTx = createFakeCheckinTx({ status: "finished" });
    await expect(
      validateCheckinMemberInTx(finishedTx, "on_time_checkin", 1, 11, "Hamza"),
    ).rejects.toMatchObject({ code: "ACTIVITY_FINISHED", status: 409 });
  });

  it("flags teams configured with zero members", async () => {
    const tx = createFakeCheckinTx({
      members: [{ id: 11, team_number: 1, name: "Ali" }],
    });
    const snapshot = await loadCheckinSnapshot(tx, "on_time_checkin");
    expect(snapshot.zeroMemberTeamNumbers).toEqual([2]);
  });
});
